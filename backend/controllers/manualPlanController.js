const ManualPlan = require("../models/ManualPlan");
const Thesis = require("../models/Thesis");
const Schedule = require("../models/Schedule");
const xlsx = require("xlsx");

const populatePlan = (query) =>
    query
        .populate('days.sessions.committees.principal', 'name')
        .populate('days.sessions.committees.examinator', 'name')
        .populate('days.sessions.committees.supervisor', 'name')
        .populate('days.sessions.committees.thesisIds', 'title highQuality')
        .populate('unassignedThesisIds', 'title highQuality');

const getManualPlan = async (req, res) => {
    try {
        const { semester } = req.query;
        if (!semester) {
            return res.status(400).json({ message: "semester query parameter is required" });
        }
        const plan = await populatePlan(ManualPlan.findOne({ semester }));
        res.json(plan);
    } catch (error) {
        console.error("getManualPlan Error:", error);
        res.status(500).json({ message: "Server error in getManualPlan" });
    }
};

const autoPlanManual = async (req, res) => {
    try {
        const { semester } = req.body;
        if (!semester) {
            return res.status(400).json({ message: "semester is required" });
        }

        // Mirror the timetable created by the top Auto-Planning button.
        const semesterTheses = await Thesis.find({ semester }).select('_id');
        const thesisIds = semesterTheses.map(t => t._id);

        const schedules = await Schedule.find({ thesis: { $in: thesisIds } })
            .populate('thesis', 'courseCode title highQuality')
            .populate('principal examinator supervisor', 'name')
            .sort({ startTime: 1, room: 1 });

        if (schedules.length === 0) {
            return res.status(400).json({
                message: "No timetable found for this semester. Run Auto-Planning at the top first."
            });
        }

        const TZ_OFFSET_MS = 7 * 60 * 60 * 1000;
        const roomNum = (r) => parseInt(String(r || "").match(/(\d+)/)?.[1] || "999");
        const byDay = {};
        const activeGroups = {};

        schedules.forEach(s => {
            if (!s.thesis || !s.startTime) return;

            const local = new Date(s.startTime.getTime() + TZ_OFFSET_MS);
            const dayKey = local.toISOString().slice(0, 10);
            const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
            const session = minutes < 12 * 60 ? "Sang" : "Chieu";
            const sessionStart = session === "Sang" ? 7 * 60 + 15 : 13 * 60 + 30;
            const slotIndex = Math.max(0, Math.floor((minutes - sessionStart) / 35));
            const room = s.room || "";
            const courseCode = (s.thesis.courseCode || "").trim();
            const juryKey = [s.supervisor, s.principal, s.examinator]
                .map(v => v?._id?.toString() || v?.toString() || "na")
                .join("|");

            if (!byDay[dayKey]) byDay[dayKey] = { Sang: [], Chieu: [] };

            const groupKey = [dayKey, session, room, courseCode, juryKey].join("||");
            let active = activeGroups[groupKey];

            // Only merge consecutive slots with the same jury; a gap means a new committee row.
            if (!active || slotIndex !== active.lastSlot + 1) {
                const entry = {
                    slotIndex,
                    room,
                    courseCode,
                    committee: {
                        courseCode,
                        room,
                        // Manual UI columns are GVHD / UV / CT.
                        // Timetable roles are GVHD(s.supervisor) / CT(s.principal) / UV(s.examinator).
                        principal: s.supervisor?._id,
                        examinator: s.examinator?._id,
                        supervisor: s.principal?._id,
                        thesisIds: [],
                    },
                };
                byDay[dayKey][session].push(entry);
                active = { entry, lastSlot: slotIndex };
                activeGroups[groupKey] = active;
            }

            active.lastSlot = slotIndex;
            active.entry.committee.thesisIds.push(s.thesis._id);
        });

        const days = Object.keys(byDay).sort().map(dayKey => ({
            date: new Date(`${dayKey}T00:00:00.000Z`),
            sessions: ["Sang", "Chieu"].map(session => ({
                session,
                committees: byDay[dayKey][session]
                    .sort((a, b) =>
                        a.slotIndex - b.slotIndex ||
                        roomNum(a.room) - roomNum(b.room) ||
                        a.courseCode.localeCompare(b.courseCode)
                    )
                    .map(item => item.committee),
            })),
        }));

        const committeeCount = days.reduce(
            (sum, d) => sum + d.sessions.reduce((s, sess) => s + sess.committees.length, 0),
            0
        );

        const scheduledThesisIds = schedules.map(s => s.thesis._id);
        const unassigned = await Thesis.find({
            semester,
            _id: { $nin: scheduledThesisIds },
        }).select('_id');

        await ManualPlan.deleteOne({ semester });
        const plan = new ManualPlan({
            semester,
            days,
            unassignedThesisIds: unassigned.map(t => t._id),
        });
        await plan.save();

        const saved = await populatePlan(ManualPlan.findOne({ semester }));
        res.status(201).json({
            message: "Manual plan rebuilt from the timetable.",
            thesisCount: schedules.length,
            committeeCount,
            clcCount: schedules.filter(s => s.thesis?.highQuality === true).length,
            unassignedCount: unassigned.length,
            numDays: days.length,
            plan: saved,
        });
    } catch (error) {
        console.error("autoPlanManual Error:", error);
        res.status(500).json({ message: "Server error during manual planning" });
    }
};
const saveManualPlan = async (req, res) => {
    try {
        const { semester, days, unassignedThesisIds } = req.body;
        if (!semester || !Array.isArray(days)) {
            return res.status(400).json({ message: "semester and days array are required" });
        }

        const cleanId = (v) => (v && v._id ? v._id : v) || null;
        const cleanDays = days.map(day => ({
            date: day.date,
            sessions: (day.sessions || []).map(sess => ({
                session: sess.session,
                committees: (sess.committees || []).map(c => ({
                    courseCode: c.courseCode || "",
                    room: c.room || "",
                    principal: cleanId(c.principal),
                    examinator: cleanId(c.examinator),
                    supervisor: cleanId(c.supervisor),
                    thesisIds: (c.thesisIds || []).map(t => cleanId(t)),
                })),
            })),
        }));

        await ManualPlan.deleteOne({ semester });
        const plan = new ManualPlan({
            semester,
            days: cleanDays,
            unassignedThesisIds: Array.isArray(unassignedThesisIds)
                ? unassignedThesisIds.map(t => cleanId(t))
                : [],
        });
        await plan.save();
        const saved = await populatePlan(ManualPlan.findOne({ semester }));
        res.status(200).json({ message: "Manual plan saved.", plan: saved });
    } catch (error) {
        console.error("saveManualPlan Error:", error);
        res.status(500).json({ message: "Server error in saveManualPlan" });
    }
};

const deleteManualPlan = async (req, res) => {
    try {
        const { semester } = req.query;
        if (!semester) {
            return res.status(400).json({ message: "semester query parameter is required to prevent accidental data loss" });
        }
        await ManualPlan.deleteOne({ semester });
        res.status(200).json({ message: "Manual plan deleted." });
    } catch (error) {
        console.error("deleteManualPlan Error:", error);
        res.status(500).json({ message: "Server error in deleteManualPlan" });
    }
};

const exportManualPlan = async (req, res) => {
    try {
        const { semester } = req.query;
        if (!semester) {
            return res.status(400).json({ message: "semester query parameter is required" });
        }
        const plan = await populatePlan(ManualPlan.findOne({ semester }));
        if (!plan) {
            return res.status(404).json({ message: "No manual plan to export" });
        }

        // Group committees by course code, one sheet per course.
        const courses = {};
        plan.days.forEach(day => day.sessions.forEach(sess => sess.committees.forEach(c => {
            const code = c.courseCode || "NO CODE";
            if (!courses[code]) courses[code] = [];
            courses[code].push({ date: day.date, session: sess.session, c });
        })));

        const courseList = Object.keys(courses).sort();
        if (courseList.length === 0) {
            return res.status(404).json({ message: "No manual plan to export" });
        }

        const wb = xlsx.utils.book_new();
        courseList.forEach(code => {
            const items = courses[code];
            const sessionGroups = [];
            const seen = {};
            items.forEach(item => {
                const key = `${new Date(item.date).toISOString()}|${item.session}`;
                if (!seen[key]) {
                    seen[key] = { date: item.date, session: item.session, committees: [] };
                    sessionGroups.push(seen[key]);
                }
                seen[key].committees.push(item.c);
            });

            const aoa = [[`MA HOC PHAN: ${code}`]];
            sessionGroups.forEach(g => {
                const dd = new Date(g.date);
                const dateLabel = `${dd.getUTCDate()}/${dd.getUTCMonth() + 1}`;
                aoa.push([`Ngay ${dateLabel}`]);
                const row1 = [g.session];
                const row2 = [""];
                const row3 = [""];
                g.committees.forEach(c => {
                    const count = c.thesisIds.length;
                    row1.push(c.principal?.name || "", count, "");
                    row2.push(c.examinator?.name || "", "", "");
                    row3.push(c.supervisor?.name || "", "", "");
                });
                aoa.push(row1, row2, row3);
            });

            const ws = xlsx.utils.aoa_to_sheet(aoa);
            ws["!cols"] = [{ wch: 12 }, { wch: 24 }, { wch: 6 }, { wch: 24 }, { wch: 6 }, { wch: 24 }, { wch: 6 }];
            xlsx.utils.book_append_sheet(wb, ws, `Lich LVTN ${code}`);
        });

        const buf = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.send(buf);
    } catch (error) {
        console.error("exportManualPlan Error:", error);
        res.status(500).json({ message: "Export error" });
    }
};

module.exports = { getManualPlan, autoPlanManual, saveManualPlan, deleteManualPlan, exportManualPlan };
