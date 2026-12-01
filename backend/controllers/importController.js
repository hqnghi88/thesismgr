const Users2 = require("../models/Users2");
const Thesis = require("../models/Thesis");
const xlsx = require("xlsx");

const normalizeName = (name) => {
    if (!name) return "";
    // Remove titles like "TS.", "ThS.", "GVC.", "PGS.", "GS." and common prefix patterns
    return name.replace(/^(TS\.|ThS\.|GVC\.|PGS\.|GS\.)\s+/ig, "").trim();
};

const importUsersFromExcel = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: "No file uploaded" });
        }

        const workbook = xlsx.read(req.file.buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const data = xlsx.utils.sheet_to_json(worksheet);

        let created = 0;
        let updated = 0;
        let skipped = 0;

        for (const row of data) {
            // Expected columns: Title, Name, Email, Code, Short
            const email = row.Email || row.email;
            const name = row.Name || row.name;

            if (!email || !name) {
                skipped++;
                continue;
            }

            // Check if user already exists
            const existingUser = await Users2.findOne({ email });

            if (existingUser) {
                // Update existing user
                existingUsers2.name = name;
                await existingUsers2.save();
                updated++;
            } else {
                // Create new user with role 'professor' and default password
                const newUser = new Users2({
                    name,
                    email,
                    password: "password123", // Default password, should be changed on first login
                    role: "professor"
                });
                await newUsers2.save();
                created++;
            }
        }

        res.status(200).json({
            message: "Import completed successfully",
            created,
            updated,
            skipped,
            total: created + updated
        });
    } catch (error) {
        console.error("Import Users Error:", error);
        res.status(500).json({ message: "Server error during import" });
    }
};

const importThesesFromExcel = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: "No file uploaded" });
        }

        const semester = req.body.semester;
        if (!semester) {
            return res.status(400).json({ message: "Semester is required" });
        }

        const workbook = xlsx.read(req.file.buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];

        // Convert to array of arrays first to find headers
        const rows = xlsx.utils.sheet_to_json(worksheet, { header: 1 });

        // Find header row (the one containing MSSV or "Họ tên SV")
        let headerRowIndex = -1;
        for (let i = 0; i < Math.min(rows.length, 10); i++) {
            const rowArr = rows[i];
            if (rowArr && rowArr.some(cell => String(cell).includes('MSSV') || String(cell).includes('Họ tên SV') || String(cell).includes('Mã sinh viên'))) {
                headerRowIndex = i;
                break;
            }
        }

        if (headerRowIndex === -1) {
            return res.status(400).json({ message: "Could not find header row in Excel (looking for MSSV or Họ tên SV)" });
        }

        // Extract course code (Mã MH) from the metadata area above the header row.
        // Typically the label sits in a cell and the value in the cell to its right (e.g. A3="Mã MH", B3="CT553H").
        const extractCourseCode = () => {
            const labelPattern = /Mã MH|Mã môn học|Mã Môn Học|Mã học phần|Mã HP|Course Code|Mã môn|mon hoc/i;
            for (let i = 0; i < Math.min(rows.length, headerRowIndex + 1); i++) {
                const rowArr = rows[i] || [];
                for (let j = 0; j < rowArr.length; j++) {
                    const cell = String(rowArr[j] || "").trim();
                    if (labelPattern.test(cell)) {
                        const value = rowArr[j + 1] !== undefined ? String(rowArr[j + 1]).trim() : "";
                        if (value) return value;
                    }
                }
            }
            // Fallback: read directly from cell B3 (index 2, column 1)
            const b3 = rows[2] && rows[2][1] !== undefined ? String(rows[2][1]).trim() : "";
            if (b3) return b3;
            return "";
        };
        const fileCourseCode = extractCourseCode();

        // Re-read data starting from content rows
        const headers = rows[headerRowIndex];
        const dataRows = rows.slice(headerRowIndex + 1);

        // The CLC column can be duplicated in the header (e.g. column E and J).
        // Find the FIRST matching header so we read the actual checkbox column.
        const normalizeHeader = (value) => String(value || "")
            .trim()
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "");
        const clcColumnIndex = headers.findIndex(h => {
            const s = normalizeHeader(h);
            return s.includes("chat luong cao") || s.includes("clc");
        });

        let count = 0;
        let clc = 0;
        for (const rowArr of dataRows) {
            if (!rowArr || rowArr.length === 0) continue;

            // Map row array to object using headers
            const row = {};
            headers.forEach((h, idx) => {
                if (h) row[String(h).trim()] = rowArr[idx];
            });

            const mssv = row['MSSV'] || row['MÃ SV'] || row['Mã SV'] || row['Mã sinh viên'];
            const studentName = row['Họ tên SV'] || row['Họ và Tên SV'] || row['Student Name'] || row['Họ và Tên'];
            let title = row['Tên đề tài'] || row['Thesis Title'] || row['Tên đề tài (Tiếng Việt và Tiếng Anh)'] || row['Tên luận văn'] || "";
            let titleEn = row['English Title'] || row['Tên đề tài tiếng Anh'] || row['Tên luận văn tiếng Anh'] || row['Thesis Title (En)'] || "";
            const supervisorName = row['GVHD'] || row['Người hướng dẫn'] || row['Supervisor'] || row['Cán bộ hướng dẫn'] || row['Cán bộ hướng dẫn khoa học'];
            // Course code comes from a fixed metadata cell (B3), applies to all theses in this file
            const courseCode = fileCourseCode || row['Mã MH'] || row['Mã môn học'] || row['Mã Môn Học'] || row['Course Code'] || row['Mã học phần'] || row['Mã HP'] || "";
            // Prefer the raw cell from the detected CLC column (column E in this file)
            // because duplicate headers make the row object unreliable.
            const highQualityRaw = (clcColumnIndex >= 0 ? rowArr[clcColumnIndex] : undefined)
                ?? row['Sinh viên Chất lượng cao']
                ?? row['Sinh vien Chat luong cao']
                ?? row['Chất lượng cao']
                ?? row['Chat luong cao']
                ?? row['CLC']
                ?? row['High Quality']
                ?? "";
            const highQuality = (() => {
                if (highQualityRaw === true || highQualityRaw === 1) return true;
                const v = String(highQualityRaw || "")
                    .trim()
                    .toLowerCase()
                    .normalize("NFD")
                    .replace(/[\u0300-\u036f]/g, "");
                return ['x', '1', 'true', 'yes', 'y', 'co', '✓', 'checked', 'sv lop clc', 'lop clc', 'clc'].includes(v);
            })();

            // If only one title is found but it contains both, split it
            // Patterns like "Vi (En)" or "Vi / En" or "Vi - En"
            if (title && !titleEn) {
                const parts = title.split(/\s*[\(\/\-]\s*/);
                if (parts.length >= 2) {
                    const firstPart = parts[0].trim();
                    const secondPart = title.match(/\((.*?)\)/)?.[1] || parts[1].trim();
                    
                    // Simple heuristic: if the second part has common English words or different alphabet, it's English
                    // But here we'll just assume the part in parentheses or after / is English
                    if (title.includes('(')) {
                        title = title.split('(')[0].trim();
                        titleEn = secondPart;
                    } else {
                        title = firstPart;
                        titleEn = secondPart;
                    }
                }
            }

            if (!mssv || !studentName || !title || !supervisorName) continue;

            const sMssv = String(mssv).trim().toLowerCase();
            const sName = String(studentName).trim().toLowerCase();
            const sSuper = String(supervisorName).trim().toLowerCase();

            // Skip template/header rows or rows containing header labels
            const skipLabels = ['mssv', 'mã sv', 'họ tên sv', 'họ và tên sv', 'gvhd', 'người hướng dẫn', 'update status', 'trạng thái'];
            if (skipLabels.includes(sMssv) || skipLabels.includes(sName) || skipLabels.includes(sSuper)) {
                continue;
            }

            const studentEmail = `${sMssv}@student.ctu.edu.vn`;

            // 1. Handle Student
            let student = await Users2.findOne({ email: studentEmail });
            if (!student) {
                student = new Users2({
                    name: String(studentName).trim(),
                    email: studentEmail,
                    password: "password123",
                    role: "student"
                });
                await student.save();
            }

            // 2. Handle Professor (REUSE LOGIC)
            const rawSuperName = String(supervisorName).trim();
            const normalizedTarget = normalizeName(rawSuperName);

            // Search by name (case insensitive containing normalized target)
            let professor = await Users2.findOne({
                role: 'professor',
                name: { $regex: new RegExp(normalizedTarget, 'i') }
            });

            if (!professor) {
                // Try relaxed search by last parts of name
                const nameParts = normalizedTarget.split(' ');
                if (nameParts.length > 1) {
                    const lastTwo = nameParts.slice(-2).join(' ');
                    professor = await Users2.findOne({
                        role: 'professor',
                        name: { $regex: new RegExp(lastTwo, 'i') }
                    });
                }
            }

            if (!professor) {
                // Still create if not found, but we tried our best to reuse
                professor = new Users2({
                    name: rawSuperName,
                    email: `${normalizedTarget.toLowerCase().replace(/\s+/g, '')}@ctu.edu.vn`,
                    password: "password123",
                    role: "professor"
                });
                await professor.save();
            }

            // 3. Create or Update Thesis
            const existingThesis = await Thesis.findOne({ student: student._id, semester });
            
            if (existingThesis) {
                // Update title, titleEn, and supervisor but preserve status if it's already progressed beyond 'approved'
                const updates = {
                    supervisor: professor._id,
                    title: String(title).trim(),
                    titleEn: String(titleEn).trim(),
                    courseCode: String(courseCode || "").trim(),
                    highQuality
                };
                
                // Only reset status to 'approved' if it's currently 'submitted' or 'under_review'
                // If it's already 'approved', 'scheduled', or 'completed', keep the current status
                if (['submitted', 'under_review'].includes(existingThesis.status)) {
                    updates.status = "approved";
                }

                await Thesis.findByIdAndUpdate(existingThesis._id, updates);
            } else {
                // New thesis
                const newThesis = new Thesis({
                    student: student._id,
                    supervisor: professor._id,
                    semester,
                    title: String(title).trim(),
                    titleEn: String(titleEn).trim(),
                    courseCode: String(courseCode || "").trim(),
                    highQuality,
                    status: "approved"
                });
                await newThesis.save();
            }
            count++;
            if (highQuality) clc++;
        }

        res.status(201).json({ message: "Theses imported successfully", count, clc });
    } catch (error) {
        console.error("Import Theses Error:", error);
        res.status(500).json({ message: "Server error during import" });
    }
};

module.exports = { importUsersFromExcel, importThesesFromExcel };
