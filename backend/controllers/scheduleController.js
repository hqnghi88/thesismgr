const Schedule = require("../models/Schedule");
const Thesis = require("../models/Thesis");
const Users2 = require("../models/Users2");
const xlsx = require("xlsx");
const mongoose = require("mongoose");
const { Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun, AlignmentType, WidthType, BorderStyle, HeadingLevel, VerticalAlign, PageOrientation } = require("docx");

const getConflicts = async (startTime, room, principalId, examinatorId, supervisorId, excludeScheduleIds = []) => {
    try {
        const excludeList = Array.isArray(excludeScheduleIds) ? excludeScheduleIds : [excludeScheduleIds];
        const query = {
            startTime,
            _id: { $nin: excludeList.filter(id => id !== null) }
        };

        const existing = await Schedule.find(query);

        const conflicts = {
            room: false,
            profs: []
        };

        const newProfs = [principalId, examinatorId, supervisorId]
            .map(p => p?.toString())
            .filter(p => p && mongoose.Types.ObjectId.isValid(p));

        existing.forEach(s => {
            if (room && s.room === room) conflicts.room = true;

            const busyProfs = [s.principal, s.examinator, s.supervisor]
                .map(p => p?.toString())
                .filter(p => p && mongoose.Types.ObjectId.isValid(p));

            newProfs.forEach(p => {
                if (busyProfs.includes(p) && !conflicts.profs.includes(p)) {
                    conflicts.profs.push(p);
                }
            });
        });

        return conflicts;
    } catch (error) {
        console.error("Conflict Check Error:", error);
        return { room: false, profs: [] };
    }
};

const autoPlan = async (req, res) => {
    try {
        const { semester } = req.body;
        let thesisQuery = {
            status: 'approved'
        };
        if (semester) {
            thesisQuery.semester = semester;
        }
        const scheduledThesisIds = await Schedule.find().distinct('thesis');
        thesisQuery._id = { $nin: scheduledThesisIds };
        const thesesToSchedule = await Thesis.find(thesisQuery).populate('supervisor student');

        if (thesesToSchedule.length === 0) {
            return res.status(200).json({ message: "No theses to schedule.", scheduled: 0 });
        }

        const professors = await Users2.find({
            role: 'professor',
            disabled: { $ne: true }
        }).sort({ name: 1 });

        if (professors.length < 3) {
            return res.status(400).json({ message: "Not enough professors available." });
        }

        // Strict priority: every CLC thesis is planned before any non-CLC thesis.
        const buildSupervisorGroups = (items) => {
            const groups = {};
            items.forEach(t => {
                const sId = t.supervisor?._id.toString();
                if (!sId) return;
                if (!groups[sId]) groups[sId] = [];
                groups[sId].push(t);
            });
            return Object.keys(groups)
                .sort((a, b) => groups[b].length - groups[a].length || a.localeCompare(b))
                .map(sId => ({ sId, theses: groups[sId] }));
        };

        const priorityGroups = [
            ...buildSupervisorGroups(thesesToSchedule.filter(t => t.highQuality === true))
                .map(g => ({ ...g, isHighQuality: true })),
            ...buildSupervisorGroups(thesesToSchedule.filter(t => t.highQuality !== true))
                .map(g => ({ ...g, isHighQuality: false })),
        ];

        const { roomCount, startDate, slotsPerDay = 14 } = req.body;
        const defaultRooms = ["Room 110/DI", "Room 111/DI", "Room 112/DI", "Room 113/DI"];
        const rooms = roomCount ? defaultRooms.slice(0, parseInt(roomCount)) : defaultRooms;

        const slotsPerSession = Math.floor(slotsPerDay / 2);
        const generateTimeSlots = (startH, startM, count) => {
            const result = [];
            let totalM = startH * 60 + startM;
            for (let i = 0; i < count; i++) {
                const h = Math.floor(totalM / 60).toString().padStart(2, '0');
                const m = (totalM % 60).toString().padStart(2, '0');
                result.push(`${h}:${m}`);
                totalM += 35; // Each slot is 35 minutes
            }
            return result;
        };

        const morningSlots = generateTimeSlots(7, 15, slotsPerSession);
        const afternoonSlots = generateTimeSlots(13, 30, slotsPerSession);

        // Anchor day: use provided startDate (YYYY-MM-DD local) or today
        const anchorDay = startDate ? new Date(startDate) : new Date();
        anchorDay.setUTCHours(0, 0, 0, 0);

        let plannedCount = 0;
        let clcPlannedCount = 0;
        let lastClcStartTime = null;
        const TZ_OFFSET = 7;

        for (const group of priorityGroups) {
            const { sId, theses, isHighQuality } = group;
            let thesisIdx = 0;

            while (thesisIdx < theses.length) {
                const remaining = theses.length - thesisIdx;
                const batchSize = Math.min(remaining, slotsPerSession);
                const currentBatch = theses.slice(thesisIdx, thesisIdx + batchSize);

                let placed = false;
                let dayOffset = 0;

                while (!placed && dayOffset < 60) {
                    const searchDay = new Date(anchorDay);
                    searchDay.setDate(anchorDay.getDate() + dayOffset);
                    searchDay.setUTCHours(0, 0, 0, 0);

                    searchLoop: for (const room of rooms) {
                        for (const shift of [morningSlots, afternoonSlots]) {
                            let availableSlots = [];
                            for (const slotStr of shift) {
                                const st = new Date(searchDay);
                                const [h, m] = slotStr.split(':');
                                st.setUTCHours(parseInt(h) - TZ_OFFSET, parseInt(m), 0, 0);
                                if (st < new Date()) continue;
                                // Non-CLC theses can only use slots strictly after the last CLC slot.
                                if (!isHighQuality && lastClcStartTime && st <= lastClcStartTime) continue;
                                const occupied = await Schedule.findOne({ startTime: st, room });
                                if (!occupied) availableSlots.push(st);
                            }

                            if (availableSlots.length >= batchSize) {
                                let busyProfIds = new Set();
                                const slotsToUse = availableSlots.slice(0, batchSize);

                                for (const st of slotsToUse) {
                                    const others = await Schedule.find({ startTime: st });
                                    others.forEach(o => {
                                        if (o.principal) busyProfIds.add(o.principal.toString());
                                        if (o.examinator) busyProfIds.add(o.examinator.toString());
                                        if (o.supervisor) busyProfIds.add(o.supervisor.toString());
                                    });
                                }

                                const candidatePool = professors.filter(p => {
                                    const pid = p._id.toString();
                                    return pid !== sId && !busyProfIds.has(pid);
                                });

                                if (candidatePool.length >= 2) {
                                    const principalId = candidatePool[0]._id;
                                    const examinatorId = candidatePool[1]._id;

                                    for (let i = 0; i < batchSize; i++) {
                                        const thesis = currentBatch[i];
                                        const startTime = slotsToUse[i];
                                        const endTime = new Date(startTime);
                                        endTime.setMinutes(startTime.getMinutes() + 35);

                                        const newSched = new Schedule({
                                            thesis: thesis._id,
                                            principal: principalId,
                                            examinator: examinatorId,
                                            supervisor: thesis.supervisor._id,
                                            student: thesis.student._id,
                                            startTime,
                                            endTime,
                                            room
                                        });
                                        await newSched.save();
                                        thesis.status = 'scheduled';
                                        await thesis.save();
                                        plannedCount++;
                                        if (thesis.highQuality === true) {
                                            clcPlannedCount++;
                                            if (!lastClcStartTime || startTime > lastClcStartTime) {
                                                lastClcStartTime = startTime;
                                            }
                                        }
                                    }
                                    placed = true;
                                    thesisIdx += batchSize;
                                    break searchLoop;
                                }
                            }
                        }
                    }
                    dayOffset++;
                }
                if (!placed) break;
            }
        }

        res.status(201).json({
            message: "Automatic planning completed.",
            scheduled: plannedCount,
            clcScheduled: clcPlannedCount
        });
    } catch (error) {
        console.error("Auto-plan Error:", error);
        res.status(500).json({ message: "Server error during planning" });
    }
};

const getSchedules = async (req, res) => {
    try {
        let query = {};
        if (req.query.semester) {
            const thesesInSemester = await Thesis.find({ semester: req.query.semester }).select('_id');
            query.thesis = { $in: thesesInSemester.map(t => t._id) };
        }
        const schedules = await Schedule.find(query)
            .populate({ path: 'thesis', populate: { path: 'student supervisor', select: 'name' } })
            .populate('principal examinator supervisor student', 'name');
        res.status(200).json(schedules);
    } catch (error) {
        console.error("getSchedules Error:", error);
        res.status(500).json({ message: "Server error in getSchedules" });
    }
};

const updateSchedule = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid schedule ID format" });
        }
        const { principal, examinator, supervisor, startTime, endTime, room } = req.body;
        const schedule = await Schedule.findById(req.params.id);
        if (!schedule) return res.status(404).json({ message: "Schedule not found" });

        if (principal) schedule.principal = principal;
        if (examinator) schedule.examinator = examinator;
        if (supervisor) schedule.supervisor = supervisor;
        if (startTime) schedule.startTime = startTime;
        if (endTime) schedule.endTime = endTime;
        if (room) schedule.room = room;

        await schedule.save();
        res.status(200).json({ message: "Updated successfully", schedule });
    } catch (error) {
        console.error("updateSchedule Error:", error);
        res.status(500).json({ message: "Server error in updateSchedule" });
    }
};

const swapSchedules = async (req, res) => {
    try {
        const { id1, id2 } = req.body;
        const s1 = await Schedule.findById(id1);
        const s2 = await Schedule.findById(id2);
        if (!s1 || !s2) return res.status(404).json({ message: "One or both schedules not found" });

        const temp = { startTime: s1.startTime, endTime: s1.endTime, room: s1.room };
        s1.startTime = s2.startTime; s1.endTime = s2.endTime; s1.room = s2.room;
        s2.startTime = temp.startTime; s2.endTime = temp.endTime; s2.room = temp.room;

        await s1.save();
        await s2.save();
        res.status(200).json({ message: "Swapped successfully" });
    } catch (error) {
        console.error("swapSchedules Error:", error);
        res.status(500).json({ message: "Server error in swapSchedules" });
    }
};

const deleteSchedule = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid schedule ID format" });
        }
        const schedule = await Schedule.findById(req.params.id);
        if (!schedule) return res.status(404).json({ message: "Not found" });
        await Thesis.findByIdAndUpdate(schedule.thesis, { status: 'approved' });
        await Schedule.findByIdAndDelete(req.params.id);
        res.status(200).json({ message: "Deleted" });
    } catch (error) {
        console.error("deleteSchedule Error:", error);
        res.status(500).json({ message: "Server error in deleteSchedule" });
    }
};

const deleteAllSchedules = async (req, res) => {
    try {
        console.log("Admin clearing schedules...");

        const semester = req.query.semester;
        if (!semester) {
            return res.status(400).json({ message: "semester query parameter is required to prevent accidental data loss" });
        }

        const thesesInSemester = await Thesis.find({ semester }).select('_id');
        const thesisIds = thesesInSemester.map(t => t._id);
        const scheduleQuery = { thesis: { $in: thesisIds } };
        const thesisQuery = { _id: { $in: thesisIds }, status: 'scheduled' };

        const deleteResult = await Schedule.deleteMany(scheduleQuery);
        console.log(`Deleted ${deleteResult.deletedCount || 0} schedules.`);

        const updateResult = await Thesis.updateMany(
            thesisQuery,
            { $set: { status: 'approved' } }
        );
        console.log(`Reset ${updateResult.modifiedCount || 0} theses from 'scheduled' to 'approved'.`);

        res.status(200).json({
            message: "Successfully cleared schedules.",
            details: {
                deletedCount: deleteResult.deletedCount || 0,
                updatedCount: updateResult.modifiedCount || 0
            }
        });
    } catch (error) {
        console.error("Delete All Schedules Error:", error);
        res.status(500).json({
            message: "Failed to clear schedules",
            error: error.message
        });
    }
};

const exportSchedules = async (req, res) => {
    try {
        let query = {};
        if (req.query.semester) {
            const thesesInSemester = await Thesis.find({ semester: req.query.semester }).select('_id');
            query.thesis = { $in: thesesInSemester.map(t => t._id) };
        }
        const schedules = await Schedule.find(query).populate('thesis principal examinator supervisor student');
        const rows = [["STT", "Họ tên sinh viên và MSSV", "Tên đề tài (tiếng Việt)", "Tên đề tài (tiếng Anh)", "Giảng viên hướng dẫn", "Thành viên Hội đồng", "Giờ bảo vệ"]];
        schedules.forEach((s, i) => {
            const studentName = s.student?.name || "-";
            const mssv = s.student?.email?.split('@')[0].toUpperCase() || "-";
            rows.push([
                i + 1,
                `${studentName} (${mssv})`,
                s.thesis?.title || "-",
                s.thesis?.titleEn || "-",
                s.supervisor?.name || "-",
                `1. ${s.principal?.name || "-"}\n2. ${s.examinator?.name || "-"}\n3. ${s.supervisor?.name || "-"}`,
                new Date(s.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
            ]);
        });
        const wb = xlsx.utils.book_new();
        const ws = xlsx.utils.aoa_to_sheet(rows);
        xlsx.utils.book_append_sheet(wb, ws, "Jury");
        const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.send(buf);
    } catch (error) {
        res.status(500).json({ message: "Export error" });
    }
};

const exportDocx = async (req, res) => {
    try {
        const { AlignmentType, WidthType, BorderStyle, VerticalAlign, PageOrientation } = require("docx");
        let query = {};
        if (req.query.semester) {
            const thesesInSemester = await Thesis.find({ semester: req.query.semester }).select('_id');
            query.thesis = { $in: thesesInSemester.map(t => t._id) };
        }
        const schedules = await Schedule.find(query)
            .populate('thesis principal examinator supervisor student')
            .sort({ startTime: 1, room: 1 });

        if (schedules.length === 0) return res.status(404).json({ message: "No data to export" });

        const groups = {};
        const TZ_OFFSET_MS = 7 * 60 * 60 * 1000;
        schedules.forEach(s => {
            const d = new Date(new Date(s.startTime).getTime() + TZ_OFFSET_MS);
            const dateStr = d.toLocaleDateString('vi-VN', { timeZone: 'UTC' });
            if (!groups[dateStr]) groups[dateStr] = {};
            if (!groups[dateStr][s.room]) groups[dateStr][s.room] = [];
            groups[dateStr][s.room].push(s);
        });

        const children = [];

        children.push(
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "ĐẠI HỌC CẦN THƠ", bold: true, size: 24 })],
            }),
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "TRƯỜNG CÔNG NGHỆ THÔNG TIN & TRUYỀN THÔNG", bold: true, size: 24 })],
            }),
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "DANH SÁCH HỘI ĐỒNG BẢO VỆ LUẬN VĂN TỐT NGHIỆP", bold: true, size: 28 })],
                spacing: { before: 200 }
            }),
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "Khoa: Công nghệ phần mềm", italic: true, size: 24 })],
            }),
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "(Kèm theo quyết định số           /QĐ-CNTT&TT ngày     /      /2025)", size: 22 })],
            }),
            new Paragraph({
                children: [new TextRun({ text: "Ghi chú: Vai trò các thành viên Hội đồng : (1) – Chủ tịch, (2) – Ủy viên, (3) – Thư ký", italic: true, size: 18 })],
                spacing: { before: 200, after: 200 }
            })
        );

        Object.keys(groups).forEach(date => {
            Object.keys(groups[date]).forEach(room => {
                children.push(new Paragraph({
                    children: [new TextRun({ text: `Ngày ${date} - ${room.replace('Room', 'Phòng')}`, bold: true, size: 24, underline: {} })],
                    spacing: { before: 300, after: 150 }
                }));

                const tableRows = [
                    new TableRow({
                        tableHeader: true,
                        children: [
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "STT", bold: true, size: 20 })] })] }),
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Họ tên sinh viên và MSSV", bold: true, size: 20 })] })] }),
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Tên đề tài (tiếng Việt)", bold: true, size: 20 })] })] }),
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Tên đề tài (tiếng Anh)", bold: true, size: 20 })] })] }),
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Giảng viên hướng dẫn", bold: true, size: 20 })] })] }),
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Thành viên Hội đồng", bold: true, size: 20 })] })] }),
                            new TableCell({ verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Giờ bảo vệ", bold: true, size: 20 })] })] }),
                        ],
                    })
                ];

                groups[date][room].forEach((s, idx) => {
                    const localTime = new Date(new Date(s.startTime).getTime() + TZ_OFFSET_MS);
                    const timeStr = localTime.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).replace(':', 'h');
                    const studentName = s.student?.name || "-";
                    const mssv = s.student?.email?.split('@')[0].toUpperCase() || "-";

                    tableRows.push(new TableRow({
                        children: [
                            new TableCell({ children: [new Paragraph({ text: (idx + 1).toString(), alignment: AlignmentType.CENTER })] }),
                            new TableCell({ children: [new Paragraph({ text: `${studentName} (${mssv})`, size: 18 })] }),
                            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: s.thesis?.title || "-", size: 18 })] })] }),
                            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: s.thesis?.titleEn || "-", size: 18 })] })] }),
                            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: s.supervisor?.name || "-", size: 18 })] })] }),
                            new TableCell({
                                children: [
                                    new Paragraph({
                                        children: [
                                            new TextRun({ text: `1. ${s.principal?.name || "-"}`, size: 18 }),
                                            new TextRun({ text: "", break: 1 }),
                                            new TextRun({ text: `2. ${s.examinator?.name || "-"}`, size: 18 }),
                                            new TextRun({ text: "", break: 1 }),
                                            new TextRun({ text: `3. ${s.supervisor?.name || "-"}`, size: 18 }),
                                        ]
                                    })
                                ]
                            }),
                            new TableCell({ children: [new Paragraph({ text: timeStr, alignment: AlignmentType.CENTER })] }),
                        ]
                    }));
                });

                children.push(new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    columnWidths: [500, 2500, 3800, 3800, 2000, 3200, 1000],
                    rows: tableRows,
                    borders: {
                        top: { style: BorderStyle.SINGLE, size: 4 },
                        bottom: { style: BorderStyle.SINGLE, size: 4 },
                        left: { style: BorderStyle.SINGLE, size: 4 },
                        right: { style: BorderStyle.SINGLE, size: 4 },
                        insideHorizontal: { style: BorderStyle.SINGLE, size: 4 },
                        insideVertical: { style: BorderStyle.SINGLE, size: 4 },
                    }
                }));
            });
        });

        const doc = new Document({
            sections: [{
                properties: {
                    page: {
                        margin: { top: 720, bottom: 720, left: 720, right: 720 },
                        size: { width: 16838, height: 11906 },
                        orientation: PageOrientation.LANDSCAPE,
                    },
                },
                children: children,
            }],
        });

        const buffer = await Packer.toBuffer(doc);
        res.setHeader('Content-Disposition', 'attachment; filename="ListHoiDong.docx"');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.send(buffer);
    } catch (error) {
        console.error("Export Docx Error:", error);
        res.status(500).json({ message: "DOCX Export error" });
    }
};

const checkAllConflicts = async (req, res) => {
    try {
        let query = {};
        if (req.query.semester) {
            const thesesInSemester = await Thesis.find({ semester: req.query.semester }).select('_id');
            query.thesis = { $in: thesesInSemester.map(t => t._id) };
        }
        const schedules = await Schedule.find(query)
            .populate('principal examinator supervisor', 'name _id')
            .populate('thesis', 'title student')
            .populate('student', 'name');

        const timeSlotMap = {};
        schedules.forEach(s => {
            const key = new Date(s.startTime).toISOString();
            if (!timeSlotMap[key]) timeSlotMap[key] = [];
            timeSlotMap[key].push(s);
        });

        const conflictedIds = new Set();
        const details = [];

        const slotLabel = (s) => {
            const stuName = s.student?.name || (s.thesis && s.thesis.student) || "?";
            const title = s.thesis?.title || "?";
            return `${stuName} (${title})`;
        };

        Object.entries(timeSlotMap).forEach(([timeKey, slotSchedules]) => {
            if (slotSchedules.length < 2) return;
            const profMap = {};
            slotSchedules.forEach(s => {
                [s.principal, s.examinator, s.supervisor].forEach(p => {
                    if (!p?._id) return;
                    const pid = p._id.toString();
                    if (!profMap[pid]) profMap[pid] = { name: p.name, scheduleIds: [] };
                    if (!profMap[pid].scheduleIds.includes(s._id.toString()))
                        profMap[pid].scheduleIds.push(s._id.toString());
                });
            });
            Object.entries(profMap).forEach(([, { name, scheduleIds }]) => {
                if (scheduleIds.length > 1) {
                    scheduleIds.forEach(id => conflictedIds.add(id));
                    const slotLabels = scheduleIds.map(id => {
                        const sc = slotSchedules.find(x => x._id.toString() === id);
                        return sc ? slotLabel(sc) : id;
                    });
                    details.push({ professor: name, time: timeKey, scheduleIds, slotLabels });
                }
            });
        });

        res.json({
            conflictCount: details.length,
            conflictedScheduleIds: [...conflictedIds],
            details
        });
    } catch (error) {
        console.error('checkAllConflicts Error:', error);
        res.status(500).json({ message: 'Error checking conflicts' });
    }
};

module.exports = { autoPlan, getSchedules, updateSchedule, deleteSchedule, exportSchedules, exportDocx, deleteAllSchedules, swapSchedules, checkAllConflicts };
