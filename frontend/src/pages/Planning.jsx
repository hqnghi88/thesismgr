import React, { useEffect, useState } from "react";
import axios from "axios";
import { Container, Row, Col, Card, Button, Modal, Form, Badge, ListGroup, Alert, ButtonGroup, Table, Dropdown } from "react-bootstrap";
import { useNotification } from "../context/NotificationContext";
import { useSemester } from "../context/SemesterContext";
import ManualPlanning from "./ManualPlanning";

const Planning = () => {
    const { notify, confirm } = useNotification();
    const { activeSemester } = useSemester();
    const [schedules, setSchedules] = useState([]);
    const [loading, setLoading] = useState(false);
    const [editingSchedule, setEditingSchedule] = useState(null);
    const [professors, setProfessors] = useState([]);
    const [viewMode, setViewMode] = useState('manual');
    const [editForm, setEditForm] = useState({
        principal: '',
        examinator: '',
        supervisor: '',
        startTime: '',
        endTime: '',
        room: ''
    });
    const [error, setError] = useState('');
    const [showAutoPlanModal, setShowAutoPlanModal] = useState(false);
    const [movingId, setMovingId] = useState(null);
    const availableRooms = ["Room 110/DI", "Room 111/DI", "Room 112/DI", "Room 113/DI"];
    const [autoPlanParams, setAutoPlanParams] = useState({
        roomCount: 4,
        startDate: new Date().toISOString().slice(0, 10), // default to today
        slotsPerDay: 14
    });
    const [profSearch, setProfSearch] = useState('');
    const [juryClipboard, setJuryClipboard] = useState(null); // { principal, examinator }
    const [selectedIds, setSelectedIds] = useState([]); // For bulk jury assignment
    const [isDropdownSearching, setIsDropdownSearching] = useState(false);
    const [conflictIds, setConflictIds] = useState(new Set()); // schedule IDs that have conflicts
    const [conflictDetails, setConflictDetails] = useState([]);  // details for tooltip/panel
    const [checkingConflicts, setCheckingConflicts] = useState(false);
    const token = localStorage.getItem("token");

    const fetchSchedules = async () => {
        try {
            const params = {};
            if (activeSemester?._id) params.semester = activeSemester._id;
            const res = await axios.get(`${import.meta.env.VITE_API_URL}/api/schedules`, {
                headers: { Authorization: `Bearer ${token}` },
                params,
            });
            setSchedules(res.data);
            // Auto-clear conflicts on refresh so stale highlights don't linger
            setConflictIds(new Set());
            setConflictDetails([]);
        } catch (err) {
            console.error("Fetch error:", err.response?.data || err.message);
        }
    };

    const handleCheckConflicts = async () => {
        setCheckingConflicts(true);
        try {
            const params = {};
            if (activeSemester?._id) params.semester = activeSemester._id;
            const res = await axios.get(`${import.meta.env.VITE_API_URL}/api/schedule/check-conflicts`, {
                headers: { Authorization: `Bearer ${token}` },
                params,
            });
            setConflictIds(new Set(res.data.conflictedScheduleIds));
            setConflictDetails(res.data.details);
            if (res.data.conflictCount === 0) {
                notify('✅ No conflicts found! Schedule is clean.');
            } else {
                notify(`⚠️ Found ${res.data.conflictCount} conflict(s). Affected cells are highlighted in orange.`);
            }
        } catch (err) {
            notify('Error checking conflicts');
        } finally {
            setCheckingConflicts(false);
        }
    };

    const fetchProfessors = async () => {
        try {
            const res = await axios.get(`${import.meta.env.VITE_API_URL}/api/professors`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            setProfessors(res.data);
        } catch (err) {
            console.error("Fetch professors error:", err.response?.data || err.message);
        }
    };

    const handleEdit = (schedule) => {
        setEditingSchedule(schedule._id);
        setEditForm({
            principal: schedule.principal?._id || '',
            examinator: schedule.examinator?._id || '',
            supervisor: schedule.supervisor?._id || '',
            startTime: new Date(schedule.startTime).toISOString().slice(0, 16),
            endTime: new Date(schedule.endTime).toISOString().slice(0, 16),
            room: schedule.room
        });
        setError('');
    };

    const handleCancelEdit = () => {
        setEditingSchedule(null);
        setEditForm({
            principal: '',
            examinator: '',
            supervisor: '',
            startTime: '',
            endTime: '',
            room: ''
        });
        setError('');
    };

    const handleUpdateSchedule = async (e) => {
        e.preventDefault();
        setError('');
        try {
            await axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${editingSchedule}`, {
                ...editForm,
                startTime: new Date(editForm.startTime).toISOString(),
                endTime: new Date(editForm.endTime).toISOString()
            }, {
                headers: { Authorization: `Bearer ${token}` },
            });
            handleCancelEdit();
            fetchSchedules();
        } catch (err) {
            setError(err.response?.data?.message || "Error updating schedule");
        }
    };

    const quickUpdateRoom = async (scheduleId, newRoom) => {
        try {
            const schedule = schedules.find(s => s._id === scheduleId);
            await axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${scheduleId}`, {
                room: newRoom,
                principal: schedule.principal?._id,
                examinator: schedule.examinator?._id,
                supervisor: schedule.supervisor?._id,
                startTime: schedule.startTime,
                endTime: schedule.endTime
            }, {
                headers: { Authorization: `Bearer ${token}` },
            });
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error updating room");
        }
    };

    const quickUpdateTime = async (scheduleId, timeShift) => {
        try {
            const schedule = schedules.find(s => s._id === scheduleId);
            const currentStart = new Date(schedule.startTime);
            const currentEnd = new Date(schedule.endTime);

            currentStart.setMinutes(currentStart.getMinutes() + (timeShift * 35));
            currentEnd.setMinutes(currentEnd.getMinutes() + (timeShift * 35));

            await axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${scheduleId}`, {
                startTime: currentStart.toISOString(),
                endTime: currentEnd.toISOString(),
                room: schedule.room,
                principal: schedule.principal?._id,
                examinator: schedule.examinator?._id,
                supervisor: schedule.supervisor?._id
            }, {
                headers: { Authorization: `Bearer ${token}` },
            });
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error updating time");
        }
    };

    const getLocalDateString = (isoDay) => {
        const d = new Date(isoDay);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    const handleShiftDay = async (rawDate, newDateStr) => {
        if (!newDateStr) return;
        if (getLocalDateString(rawDate) === newDateStr) return;

        const oldLocal = new Date(`${getLocalDateString(rawDate)}T00:00:00`);
        const newLocal = new Date(`${newDateStr}T00:00:00`);
        if (isNaN(newLocal.getTime())) return;

        const dayDiff = Math.round((newLocal - oldLocal) / (24 * 60 * 60 * 1000));
        if (dayDiff === 0) return;

        const daySchedules = schedules.filter(s => {
            const sd = new Date(s.startTime);
            sd.setHours(0, 0, 0, 0);
            return sd.toISOString() === rawDate;
        });
        if (daySchedules.length === 0) return;

        const label = new Date(rawDate).toLocaleDateString('vi-VN');
        if (!(await confirm(
            `Move all ${daySchedules.length} schedule(s) from ${label} to ${newDateStr}? Each slot keeps its time of day.`,
            "Move Day",
            { requirePhrase: "MOVE" }
        ))) return;

        try {
            await Promise.all(daySchedules.map(s => {
                const newStart = new Date(s.startTime);
                const newEnd = new Date(s.endTime);
                newStart.setDate(newStart.getDate() + dayDiff);
                newEnd.setDate(newEnd.getDate() + dayDiff);
                return axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${s._id}`, {
                    startTime: newStart.toISOString(),
                    endTime: newEnd.toISOString(),
                    room: s.room,
                    principal: s.principal?._id,
                    examinator: s.examinator?._id,
                    supervisor: s.supervisor?._id
                }, {
                    headers: { Authorization: `Bearer ${token}` },
                });
            }));
            notify(`Moved ${daySchedules.length} schedule(s) to ${newDateStr}`);
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error moving day");
        }
    };

    const handleMoveOrSwap = async (targetId, targetTime, targetRoom) => {
        if (isDropdownSearching) return;
        if (!movingId) {
            setMovingId(targetId);
            return;
        }

        // If clicking the same one, cancel
        if (movingId === targetId) {
            setMovingId(null);
            return;
        }

        const source = schedules.find(s => s._id === movingId);

        try {
            if (targetId) {
                // ATOMIC SWAP
                await axios.post(`${import.meta.env.VITE_API_URL}/api/schedule/swap`, {
                    id1: movingId,
                    id2: targetId
                }, { headers: { Authorization: `Bearer ${token}` } });

                // notify("Swapped positions successfully!");
            } else {
                // MOVE LOGIC (to empty slot)
                const newStart = new Date(targetTime);
                const newEnd = new Date(newStart);
                newEnd.setMinutes(newEnd.getMinutes() + 35);

                await axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${source._id}`, {
                    startTime: newStart.toISOString(),
                    endTime: newEnd.toISOString(),
                    room: targetRoom,
                    principal: source.principal?._id,
                    examinator: source.examinator?._id,
                    supervisor: source.supervisor?._id
                }, { headers: { Authorization: `Bearer ${token}` } });

                // notify("Moved to new slot!");
            }
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error reorganizing schedule");
        } finally {
            setMovingId(null);
        }
    };

    const quickSwapProfessor = async (scheduleId, role, newProfId) => {
        try {
            const schedule = schedules.find(s => s._id === scheduleId);
            const updates = {
                principal: schedule.principal?._id,
                examinator: schedule.examinator?._id,
                supervisor: schedule.supervisor?._id,
                startTime: schedule.startTime,
                endTime: schedule.endTime,
                room: schedule.room
            };
            updates[role] = newProfId;

            await axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${scheduleId}`, updates, {
                headers: { Authorization: `Bearer ${token}` },
            });
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error swapping professor");
        }
    };

    const copyJury = (schedule) => {
        if (!schedule.principal || !schedule.examinator) {
            notify("Cannot copy: Jury members are missing");
            return;
        }
        setJuryClipboard({
            principal: schedule.principal,
            examinator: schedule.examinator
        });
        // notify(`Copied Jury: ${schedule.principal.name} & ${schedule.examinator.name}`);
    };

    const pasteJury = async (scheduleId) => {
        if (!juryClipboard) return;
        try {
            const schedule = schedules.find(s => s._id === scheduleId);
            const updates = {
                principal: juryClipboard.principal._id,
                examinator: juryClipboard.examinator._id,
                supervisor: schedule.supervisor?._id,
                startTime: schedule.startTime,
                endTime: schedule.endTime,
                room: schedule.room
            };

            await axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${scheduleId}`, updates, {
                headers: { Authorization: `Bearer ${token}` },
            });
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error applying jury");
        }
    };

    const toggleSelection = (e, id) => {
        e.stopPropagation();
        setSelectedIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    const handleBulkJuryAssign = async (principalId, examinatorId) => {
        if (selectedIds.length === 0) return;
        setLoading(true);
        try {
            // Sequential updates to avoid DB lock issues on small server (or use Promise.all)
            await Promise.all(selectedIds.map(id => {
                const s = schedules.find(sched => sched._id === id);
                return axios.put(`${import.meta.env.VITE_API_URL}/api/schedule/${id}`, {
                    principal: principalId,
                    examinator: examinatorId,
                    supervisor: s.supervisor?._id,
                    startTime: s.startTime,
                    endTime: s.endTime,
                    room: s.room
                }, { headers: { Authorization: `Bearer ${token}` } });
            }));
            notify(`Successfully updated ${selectedIds.length} jury committees.`);
            setSelectedIds([]);
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error during bulk assignment");
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id) => {
        if (!(await confirm("Are you sure you want to delete this schedule?"))) return;
        try {
            await axios.delete(`${import.meta.env.VITE_API_URL}/api/schedule/${id}`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            fetchSchedules();
        } catch (err) {
            notify("Error deleting schedule");
        }
    };

    const handleDeleteAllSchedules = async () => {
        if (!activeSemester?._id) {
            notify("No active semester selected");
            return;
        }
        if (!(await confirm(
            `Are you sure you want to delete ALL schedules for ${activeSemester.displayName}? This will reset all thesis statuses back to 'approved'. This cannot be undone.`,
            "Danger: Delete All Schedules",
            { requirePhrase: "DELETE" }
        ))) return;
        try {
            const params = { semester: activeSemester._id };
            const res = await axios.delete(`${import.meta.env.VITE_API_URL}/api/schedule/all`, {
                headers: { Authorization: `Bearer ${token}` },
                params,
            });
            notify(res.data.message);
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error deleting all schedules");
        }
    };

    const handleAutoPlan = async () => {
        const startLabel = new Date(autoPlanParams.startDate).toLocaleDateString('vi-VN');
        if (!(await confirm(
            `Run auto-planning for approved theses that are not yet scheduled?\n\nFrom ${startLabel}, ${autoPlanParams.roomCount} room(s), ${autoPlanParams.slotsPerDay} slots/day. This does not modify existing schedules.`,
            "Run Auto-Planning"
        ))) return;

        setLoading(true);
        setShowAutoPlanModal(false);
        try {
            const payload = { ...autoPlanParams };
            if (activeSemester?._id) payload.semester = activeSemester._id;
            const res = await axios.post(`${import.meta.env.VITE_API_URL}/api/schedule/auto-plan`, payload, {
                headers: { Authorization: `Bearer ${token}` },
            });
            notify(`${res.data.message}\n- Scheduled: ${res.data.scheduled}`);
            fetchSchedules();
        } catch (err) {
            notify(err.response?.data?.message || "Error during planning");
        } finally {
            setLoading(false);
        }
    };

    const handleExport = async () => {
        try {
            const params = {};
            if (activeSemester?._id) params.semester = activeSemester._id;
            const res = await axios.get(`${import.meta.env.VITE_API_URL}/api/schedule/export`, {
                headers: { Authorization: `Bearer ${token}` },
                params,
                responseType: 'blob'
            });
            const blob = new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', 'jury_schedule_export.xlsx');
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (err) {
            notify("Error exporting Excel");
        }
    };

    const handleExportDocx = async () => {
        try {
            const params = {};
            if (activeSemester?._id) params.semester = activeSemester._id;
            const res = await axios.get(`${import.meta.env.VITE_API_URL}/api/schedule/export-docx`, {
                headers: { Authorization: `Bearer ${token}` },
                params,
                responseType: 'blob'
            });
            const blob = new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', 'ListHoiDong.docx');
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (err) {
            notify("Error exporting Word document");
        }
    };

    useEffect(() => {
        fetchSchedules();
        fetchProfessors();
    }, [activeSemester]);

    const generateTimetable = () => {
        const morningSlots = ["07:15", "07:50", "08:25", "09:00", "09:35", "10:10", "10:45"];
        const afternoonSlots = ["13:30", "14:05", "14:40", "15:15", "15:50", "16:25", "17:00"];
        const allStandardTimeSlots = [...morningSlots, ...afternoonSlots];

        const dates = [...new Set(schedules.map(s => {
            const d = new Date(s.startTime);
            d.setHours(0, 0, 0, 0);
            return d.toISOString();
        }))].sort();

        return dates.map(isoDay => {
            const dateObj = new Date(isoDay);
            const dateLabel = dateObj.toLocaleDateString('vi-VN');
            const daySchedules = schedules.filter(s => {
                const sd = new Date(s.startTime);
                sd.setHours(0, 0, 0, 0);
                return sd.toISOString() === isoDay;
            });
            const rooms = [...new Set([...availableRooms, ...daySchedules.map(s => s.room)])].sort();

            const timetableData = {};
            daySchedules.forEach(schedule => {
                const time = new Date(schedule.startTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
                timetableData[`${time}-${schedule.room}`] = schedule;
            });

            return { date: dateLabel, rooms, timeSlots: allStandardTimeSlots, timetableData, rawDate: isoDay };
        });
    };

    const dayWiseTimetables = generateTimetable();

    // Statistical Summary Logic
    const getProfessorStats = () => {
        const statsMap = {};
        professors.forEach(p => {
            statsMap[p._id] = { name: p.name, supervisor: 0, principal: 0, examinator: 0, total: 0 };
        });

        schedules.forEach(s => {
            if (s.supervisor?._id && statsMap[s.supervisor._id]) {
                statsMap[s.supervisor._id].supervisor++;
                statsMap[s.supervisor._id].total++;
            }
            if (s.principal?._id && statsMap[s.principal._id]) {
                statsMap[s.principal._id].principal++;
                statsMap[s.principal._id].total++;
            }
            if (s.examinator?._id && statsMap[s.examinator._id]) {
                statsMap[s.examinator._id].examinator++;
                statsMap[s.examinator._id].total++;
            }
        });

        return {
            map: statsMap,
            list: Object.values(statsMap).sort((a, b) => b.total - a.total)
        };
    };

    const professorStats = getProfessorStats();

    return (
        <Container fluid className="py-4" style={{ marginTop: '70px', backgroundColor: '#f8f9fa', minHeight: '100vh' }}>
            <Container fluid>
                <div className="d-flex justify-content-between align-items-center mb-4">
                    <div>
                        <h2 className="fw-bold m-0">Jury Planning</h2>
                        {activeSemester && <p className="text-muted mb-0 mt-1">{activeSemester.displayName}</p>}
                    </div>
                    <ButtonGroup size="sm">
                        <Button variant={viewMode === 'manual' ? 'primary' : 'outline-primary'} onClick={() => setViewMode('manual')}>🗓️ Manual</Button>
                        <Button variant={viewMode === 'timetable' ? 'primary' : 'outline-primary'} onClick={() => setViewMode('timetable')}>📊 Timetable</Button>
                        <Button variant={viewMode === 'cards' ? 'primary' : 'outline-primary'} onClick={() => setViewMode('cards')}>📋 List View</Button>
                        <Button variant={viewMode === 'summary' ? 'primary' : 'outline-primary'} onClick={() => setViewMode('summary')}>📈 Summary</Button>
                    </ButtonGroup>
                </div>

                {/* Floating Bulk Action Bar */}
                {selectedIds.length > 0 && viewMode === 'timetable' && (
                    <div className="position-fixed bottom-0 start-50 translate-middle-x mb-4 z-3 shadow-lg w-75" style={{ transition: 'all 0.3s ease' }}>
                        <Card className="rounded-pill border-primary border-2 shadow p-2 bg-white">
                            <div className="d-flex align-items-center justify-content-between px-3">
                                <div className="d-flex align-items-center gap-2">
                                    <Badge bg="primary" className="rounded-pill px-3 py-2">{selectedIds.length} Selected</Badge>
                                    <div className="vr mx-2"></div>
                                    <span className="small fw-bold text-muted d-none d-md-inline">Bulk Actions:</span>
                                </div>
                                <div className="d-flex gap-2">
                                    {juryClipboard ? (
                                        <Button
                                            variant="success"
                                            size="sm"
                                            className="rounded-pill px-4 fw-bold"
                                            onClick={() => handleBulkJuryAssign(juryClipboard.principal._id, juryClipboard.examinator._id)}
                                        >
                                            ✅ Assign: {juryClipboard.principal.name} + {juryClipboard.examinator.name}
                                        </Button>
                                    ) : (
                                        <div className="d-flex align-items-center px-3 py-1 bg-light rounded-pill border">
                                            <span className="small text-muted fw-bold">1. 📋 Copy a jury first</span>
                                        </div>
                                    )}
                                    <Button variant="outline-danger" size="sm" className="rounded-pill px-3" onClick={() => setSelectedIds([])}>Deselect All</Button>
                                </div>
                            </div>
                        </Card>
                    </div>
                )}


                <Card className="border-0 shadow-sm mb-4">
                    <Card.Body className="d-flex gap-2 flex-wrap align-items-center">
                        <Button variant="success" onClick={() => setShowAutoPlanModal(true)} disabled={loading}>
                            {loading ? "Planning..." : "🤖 Run Auto-Planning"}
                        </Button>
                        <Button variant="outline-danger" onClick={handleDeleteAllSchedules}>🗑️ Clear All</Button>
                        <Button variant="primary" onClick={handleExport}>📥 Export Excel</Button>
                        <Button variant="info" className="text-white" onClick={handleExportDocx}>📝 Export Word</Button>
                        <div className="ms-auto d-flex align-items-center gap-2">
                            {conflictIds.size > 0 && (
                                <Badge bg="danger" className="rounded-pill px-3 py-2" style={{ fontSize: '0.85rem' }}>
                                    ⚠️ {conflictIds.size} conflict{conflictIds.size > 1 ? 's' : ''}
                                </Badge>
                            )}
                            <Button
                                variant={conflictIds.size > 0 ? 'warning' : 'outline-warning'}
                                onClick={handleCheckConflicts}
                                disabled={checkingConflicts}
                                className="fw-semibold"
                            >
                                {checkingConflicts ? '🔄 Checking...' : '⚠️ Check Conflicts'}
                            </Button>
                            {conflictIds.size > 0 && (
                                <Button variant="outline-secondary" size="sm" onClick={() => { setConflictIds(new Set()); setConflictDetails([]); }}>
                                    ✕ Clear
                                </Button>
                            )}
                        </div>
                    </Card.Body>
                    {conflictDetails.length > 0 && (
                        <div className="px-3 pb-3">
                            <div className="alert alert-warning py-2 mb-0 small">
                                <strong>⚠️ Conflicts detected:</strong>
                                <ul className="mb-0 mt-1 ps-3">
                                    {conflictDetails.map((d, i) => (
                                        <li key={i} className="mb-1">
                                            <strong>{d.professor}</strong> is double-booked at{' '}
                                            {new Date(new Date(d.time).getTime() + 7*3600000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}
                                            {d.slotLabels && d.slotLabels.length > 0 && (
                                                <>
                                                    {' — '}
                                                    {d.slotLabels.map((label, j) => (
                                                        <span key={j} className="text-danger">{j > 0 && ' & '}{label}</span>
                                                    ))}
                                                </>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    )}
                </Card>

                {/* AutoPlan Config Modal */}
                <Modal show={showAutoPlanModal} onHide={() => setShowAutoPlanModal(false)} centered>
                    <Modal.Header closeButton>
                        <Modal.Title>🤖 Auto-Planning Configuration</Modal.Title>
                    </Modal.Header>
                    <Modal.Body>
                        <Form.Group className="mb-3">
                            <Form.Label className="fw-semibold">📅 Start Date for Planning</Form.Label>
                            <Form.Control
                                type="date"
                                value={autoPlanParams.startDate}
                                min={new Date().toISOString().slice(0, 10)}
                                onChange={(e) => setAutoPlanParams({ ...autoPlanParams, startDate: e.target.value })}
                            />
                            <Form.Text className="text-muted">
                                Defenses will be scheduled from this date onwards.
                            </Form.Text>
                        </Form.Group>
                        <Form.Group className="mb-3">
                            <Form.Label className="fw-semibold">Number of Rooms to Use</Form.Label>
                            <Form.Select
                                value={autoPlanParams.roomCount}
                                onChange={(e) => setAutoPlanParams({ ...autoPlanParams, roomCount: parseInt(e.target.value) })}
                            >
                                <option value="1">1 Room (110/DI)</option>
                                <option value="2">2 Rooms (110, 111)</option>
                                <option value="3">3 Rooms (110, 111, 112)</option>
                                <option value="4">4 Rooms (All Rooms)</option>
                            </Form.Select>
                            <Form.Text className="text-muted">
                                Limiting rooms will spread the defense schedule across more days.
                            </Form.Text>
                        </Form.Group>
                        <Form.Group className="mb-3">
                            <Form.Label className="fw-semibold">Slots per Day</Form.Label>
                            <Form.Select
                                value={autoPlanParams.slotsPerDay}
                                onChange={(e) => setAutoPlanParams({ ...autoPlanParams, slotsPerDay: parseInt(e.target.value) })}
                            >
                                <option value={8}>8 Slots (4 morning, 4 afternoon)</option>
                                <option value={10}>10 Slots (5 morning, 5 afternoon)</option>
                                <option value={12}>12 Slots (6 morning, 6 afternoon)</option>
                                <option value={14}>14 Slots (7 morning, 7 afternoon)</option>
                            </Form.Select>
                            <Form.Text className="text-muted">
                                Total defense slots available per room each day.
                            </Form.Text>
                        </Form.Group>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button variant="secondary" onClick={() => setShowAutoPlanModal(false)}>Cancel</Button>
                        <Button variant="success" onClick={handleAutoPlan}>Start Planning</Button>
                    </Modal.Footer>
                </Modal>

                <Modal show={editingSchedule !== null} onHide={handleCancelEdit} size="lg">
                    <Modal.Header closeButton><Modal.Title>Edit Schedule</Modal.Title></Modal.Header>
                    <Modal.Body>
                        {error && <Alert variant="danger">{error}</Alert>}
                        <Form onSubmit={handleUpdateSchedule}>
                            <Row>
                                <Col md={6} className="mb-3">
                                    <Form.Label className="fw-semibold">Principal</Form.Label>
                                    <Form.Select value={editForm.principal} onChange={(e) => setEditForm({ ...editForm, principal: e.target.value })} required>
                                        <option value="">Select Principal</option>
                                        {professors.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                                    </Form.Select>
                                </Col>
                                <Col md={6} className="mb-3">
                                    <Form.Label className="fw-semibold">Examinator</Form.Label>
                                    <Form.Select value={editForm.examinator} onChange={(e) => setEditForm({ ...editForm, examinator: e.target.value })} required>
                                        <option value="">Select Examinator</option>
                                        {professors.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                                    </Form.Select>
                                </Col>
                                <Col md={6} className="mb-3">
                                    <Form.Label className="fw-semibold">Supervisor</Form.Label>
                                    <Form.Select value={editForm.supervisor} onChange={(e) => setEditForm({ ...editForm, supervisor: e.target.value })} required>
                                        <option value="">Select Supervisor</option>
                                        {professors.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                                    </Form.Select>
                                </Col>
                                <Col md={6} className="mb-3">
                                    <Form.Label className="fw-semibold">Room</Form.Label>
                                    <Form.Control type="text" value={editForm.room} onChange={(e) => setEditForm({ ...editForm, room: e.target.value })} required />
                                </Col>
                                <Col md={6} className="mb-3">
                                    <Form.Label className="fw-semibold">Start Time</Form.Label>
                                    <Form.Control type="datetime-local" value={editForm.startTime} onChange={(e) => setEditForm({ ...editForm, startTime: e.target.value })} required />
                                </Col>
                                <Col md={6} className="mb-3">
                                    <Form.Label className="fw-semibold">End Time</Form.Label>
                                    <Form.Control type="datetime-local" value={editForm.endTime} onChange={(e) => setEditForm({ ...editForm, endTime: e.target.value })} required />
                                </Col>
                            </Row>
                            <div className="d-flex gap-2 justify-content-end mt-3">
                                <Button variant="secondary" onClick={handleCancelEdit}>Cancel</Button>
                                <Button variant="success" type="submit">Update Schedule</Button>
                            </div>
                        </Form>
                    </Modal.Body>
                </Modal>

                {viewMode === 'manual' && <ManualPlanning />}

                {viewMode === 'cards' && (
                    <Row className="g-4">
                        {schedules.map((schedule) => (
                            <Col key={schedule._id} lg={6} xl={4}>
                                <Card className="border-0 shadow-sm h-100 border-start border-success border-4">
                                    <Card.Body>
                                        <h5 className="fw-bold mb-1">📅 {schedule.thesis?.title || "Untitled"}</h5>
                                        {schedule.thesis?.titleEn && <div className="text-muted small mb-2 italic">({schedule.thesis.titleEn})</div>}
                                        <div className="mb-3 small text-muted">
                                            <div className="d-flex justify-content-between mb-1"><strong>Room:</strong> <Badge bg="info">{schedule.room}</Badge></div>
                                            <div><strong>Start:</strong> {new Date(schedule.startTime).toLocaleString()}</div>
                                        </div>
                                        <div className="d-flex flex-row flex-wrap gap-3 small mb-3 border-top pt-2 mt-2">
                                            <div className="d-flex align-items-center gap-1">👤 <strong className="me-1">Std:</strong> {schedule.student?.name} {schedule.thesis?.courseCode && <Badge bg="primary">{schedule.thesis.courseCode}</Badge>}</div>
                                            <div className="d-flex align-items-center gap-1">👨‍🏫 <strong className="me-1">SV:</strong> {schedule.supervisor?.name || "None"}</div>
                                            <div className="d-flex align-items-center gap-1">
                                                🎯 <strong className="me-1">PR:</strong>
                                                <Dropdown size="sm" onToggle={(isOpen) => { setIsDropdownSearching(isOpen); if (!isOpen) setProfSearch(''); }}>
                                                    <Dropdown.Toggle variant="link" className="p-0 text-decoration-none text-dark fw-normal">{schedule.principal?.name || "None"}</Dropdown.Toggle>
                                                    <Dropdown.Menu style={{ maxHeight: '250px', overflowY: 'auto' }}>
                                                        <div className="px-3 py-1 border-bottom bg-light sticky-top">
                                                            <Form.Control size="sm" placeholder="Search..." value={profSearch} onChange={(e) => setProfSearch(e.target.value)} onClick={(e) => e.stopPropagation()} />
                                                        </div>
                                                        {professors.filter(p => (p.name || '').toLowerCase().includes(profSearch.toLowerCase())).map(p => (
                                                            <Dropdown.Item key={p._id} onClick={(e) => { e.stopPropagation(); quickSwapProfessor(schedule._id, 'principal', p._id); }} active={p._id === schedule.principal?._id}>{p.name}</Dropdown.Item>
                                                        ))}
                                                    </Dropdown.Menu>
                                                </Dropdown>
                                            </div>
                                            <div className="d-flex align-items-center gap-1">
                                                🔍 <strong className="me-1">EX:</strong>
                                                <Dropdown size="sm" onToggle={(isOpen) => { setIsDropdownSearching(isOpen); if (!isOpen) setProfSearch(''); }}>
                                                    <Dropdown.Toggle variant="link" className="p-0 text-decoration-none text-dark fw-normal">{schedule.examinator?.name || "None"}</Dropdown.Toggle>
                                                    <Dropdown.Menu style={{ maxHeight: '250px', overflowY: 'auto' }}>
                                                        <div className="px-3 py-1 border-bottom bg-light sticky-top">
                                                            <Form.Control size="sm" placeholder="Search..." value={profSearch} onChange={(e) => setProfSearch(e.target.value)} onClick={(e) => e.stopPropagation()} />
                                                        </div>
                                                        {professors.filter(p => (p.name || '').toLowerCase().includes(profSearch.toLowerCase())).map(p => (
                                                            <Dropdown.Item key={p._id} onClick={(e) => { e.stopPropagation(); quickSwapProfessor(schedule._id, 'examinator', p._id); }} active={p._id === schedule.examinator?._id}>{p.name}</Dropdown.Item>
                                                        ))}
                                                    </Dropdown.Menu>
                                                </Dropdown>
                                            </div>
                                        </div>
                                        <div className="d-flex gap-2">
                                            <Button variant="outline-primary" size="sm" onClick={() => handleEdit(schedule)}>✏️ Edit</Button>
                                        </div>
                                    </Card.Body>
                                </Card>
                            </Col>
                        ))}
                    </Row>
                )}

                {viewMode === 'timetable' && (
                    <div className="d-flex flex-column gap-5">
                        {dayWiseTimetables.map(({ date, rooms, timeSlots, timetableData, rawDate }) => (
                            <div key={date}>
                                <div className="d-flex align-items-center gap-2 mb-3 border-bottom pb-2">
                                    <h4 className="fw-bold m-0 text-secondary">🗓️ Schedule for {date}</h4>
                                    <Form.Control
                                        type="date"
                                        value={getLocalDateString(rawDate)}
                                        onChange={(e) => handleShiftDay(rawDate, e.target.value)}
                                        style={{ width: '160px' }}
                                        title="Change the date of all schedules on this day"
                                    />
                                </div>
                                <Card className="border-0 shadow-sm overflow-hidden">
                                    <div className="table-responsive">
                                        <Table bordered hover size="sm" className="mb-0 text-center bg-white">
                                            <thead className="table-dark">
                                                <tr>
                                                    <th style={{ width: '80px', fontSize: '0.8rem' }}>Time</th>
                                                    {rooms.map(room => (
                                                        <th key={room} style={{ minWidth: '220px', fontSize: '0.8rem' }}>{room}</th>
                                                    ))}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {timeSlots.map(time => (
                                                    <tr key={time}>
                                                        <td className="fw-bold align-middle bg-light small" style={{ fontSize: '0.75rem' }}>{time}</td>
                                                        {rooms.map(room => {
                                                            const s = timetableData[`${time}-${room}`];
                                                            const isMoving = movingId === s?._id;

                                                            // Calculate ISO string for this slot
                                                            const [h, m] = time.split(':');
                                                            const slotDate = new Date(rawDate);
                                                            slotDate.setHours(parseInt(h), parseInt(m), 0, 0);

                                                            return (
                                                                <td
                                                                    key={`${time}-${room}`}
                                                                    className={`p-1 align-middle cursor-pointer transition-all ${movingId ? (s ? (isMoving ? 'bg-primary-subtle' : 'bg-warning-subtle') : 'bg-success-subtle') : ''}`}
                                                                    style={{ height: '140px', cursor: 'pointer' }}
                                                                    onClick={() => handleMoveOrSwap(s?._id, slotDate.toISOString(), room)}
                                                                >
                                                                    {s ? (
                                                                        <div className={`text-start p-1 rounded h-100 d-flex flex-column shadow-sm border-start border-3 ${isMoving ? 'border-danger animate-pulse shadow' : conflictIds.has(s._id) ? 'border-warning' : 'border-primary'}`} style={{ backgroundColor: isMoving ? '#fff' : conflictIds.has(s._id) ? '#fffbeb' : selectedIds.includes(s._id) ? '#eef6ff' : '#fff', opacity: isMoving ? 0.8 : 1 }}>
                                                                            {/* Title + conflict badge + checkbox */}
                                                                            <div className="d-flex justify-content-between align-items-start mb-1 gap-1">
                                                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                                                    {conflictIds.has(s._id) && (
                                                                                        <div className="d-inline-flex align-items-center gap-1 mb-1 px-1 rounded" style={{ backgroundColor: '#fef3c7', border: '1px solid #f59e0b', fontSize: '0.6rem', fontWeight: 700, color: '#92400e' }}>
                                                                                            ⚠️ CONFLICT
                                                                                        </div>
                                                                                    )}
                                                                                    {s.thesis?.highQuality && (
                                                                                        <Badge bg="warning" text="dark" className="mb-1" style={{ fontSize: '0.58rem', fontWeight: 700 }}>CLC</Badge>
                                                                                    )}
                                                                                    <div className="text-muted fw-semibold" style={{ fontSize: '0.72rem', lineHeight: '1.3', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={s.thesis?.titleEn ? `${s.thesis.title} (${s.thesis.titleEn})` : s.thesis?.title}>{s.thesis?.titleEn ? `${s.thesis.title} (${s.thesis.titleEn})` : (s.thesis?.title || "Untitled")}</div>
                                                                                </div>
                                                                                <input
                                                                                    type="checkbox"
                                                                                    checked={selectedIds.includes(s._id)}
                                                                                    onChange={(e) => toggleSelection(e, s._id)}
                                                                                    onClick={(e) => e.stopPropagation()}
                                                                                    style={{ width: '14px', height: '14px', cursor: 'pointer', flexShrink: 0 }}
                                                                                />
                                                                            </div>
                                                                            {/* Student */}
                                                                            <div className="text-truncate fw-semibold text-dark mb-1" style={{ fontSize: '0.68rem' }}>
                                                                                👤 {s.student?.name} {s.thesis?.courseCode && <span className="text-primary fw-bold">({s.thesis.courseCode})</span>}
                                                                            </div>
                                                                            {/* Jury rows — BIG & clickable */}
                                                                            <div className="d-flex flex-column gap-1 mt-auto border-top pt-1" onClick={(e) => e.stopPropagation()}>
                                                                                {/* Supervisor — read-only */}
                                                                                <div className="d-flex align-items-center gap-1 px-1 py-1 rounded" style={{ backgroundColor: '#f0fdf4' }}>
                                                                                    <span style={{ fontSize: '0.7rem', color: '#16a34a', fontWeight: 700, minWidth: '22px' }}>SV</span>
                                                                                    <span className="fw-bold text-success text-truncate" title={s.supervisor?.name} style={{ fontSize: '0.92rem' }}>{s.supervisor?.name || <span className="text-danger">⚠️</span>}</span>
                                                                                </div>
                                                                                {/* Principal — clickable dropdown */}
                                                                                <Dropdown onToggle={(isOpen) => { setIsDropdownSearching(isOpen); if (!isOpen) setProfSearch(''); }}>
                                                                                    <Dropdown.Toggle as="div" className="d-flex align-items-center gap-1 px-1 py-1 rounded" style={{ backgroundColor: '#eff6ff', cursor: 'pointer' }}>
                                                                                        <span style={{ fontSize: '0.7rem', color: '#1d4ed8', fontWeight: 700, minWidth: '22px' }}>PR</span>
                                                                                        <span className="fw-bold text-primary text-truncate" title={s.principal?.name} style={{ fontSize: '0.92rem' }}>{s.principal?.name || <span className="text-danger">⚠️</span>}</span>
                                                                                        <span className="ms-auto text-muted" style={{ fontSize: '0.65rem' }}>▾</span>
                                                                                    </Dropdown.Toggle>
                                                                                    <Dropdown.Menu style={{ maxHeight: '350px', overflowY: 'auto', minWidth: '250px' }}>
                                                                                        <div className="px-3 py-1 border-bottom bg-light sticky-top">
                                                                                            <Form.Control size="sm" placeholder="Search professor..." value={profSearch} onChange={(e) => setProfSearch(e.target.value)} onClick={(e) => e.stopPropagation()} autoFocus />
                                                                                        </div>
                                                                                        {professors.filter(p => (p.name || '').toLowerCase().includes(profSearch.toLowerCase())).map(p => <Dropdown.Item key={p._id} onClick={(e) => { e.stopPropagation(); quickSwapProfessor(s._id, 'principal', p._id); setProfSearch(''); }} active={p._id === s.principal?._id}>{p.name}</Dropdown.Item>)}
                                                                                    </Dropdown.Menu>
                                                                                </Dropdown>
                                                                                {/* Examinator — clickable dropdown */}
                                                                                <Dropdown onToggle={(isOpen) => { setIsDropdownSearching(isOpen); if (!isOpen) setProfSearch(''); }}>
                                                                                    <Dropdown.Toggle as="div" className="d-flex align-items-center gap-1 px-1 py-1 rounded" style={{ backgroundColor: '#faf5ff', cursor: 'pointer' }}>
                                                                                        <span style={{ fontSize: '0.7rem', color: '#7c3aed', fontWeight: 700, minWidth: '22px' }}>EX</span>
                                                                                        <span className="fw-bold text-truncate" title={s.examinator?.name} style={{ fontSize: '0.92rem', color: '#7c3aed' }}>{s.examinator?.name || <span className="text-danger">⚠️</span>}</span>
                                                                                        <span className="ms-auto text-muted" style={{ fontSize: '0.65rem' }}>▾</span>
                                                                                    </Dropdown.Toggle>
                                                                                    <Dropdown.Menu style={{ maxHeight: '350px', overflowY: 'auto', minWidth: '250px' }}>
                                                                                        <div className="px-3 py-1 border-bottom bg-light sticky-top">
                                                                                            <Form.Control size="sm" placeholder="Search professor..." value={profSearch} onChange={(e) => setProfSearch(e.target.value)} onClick={(e) => e.stopPropagation()} autoFocus />
                                                                                        </div>
                                                                                        {professors.filter(p => (p.name || '').toLowerCase().includes(profSearch.toLowerCase())).map(p => <Dropdown.Item key={p._id} onClick={(e) => { e.stopPropagation(); quickSwapProfessor(s._id, 'examinator', p._id); setProfSearch(''); }} active={p._id === s.examinator?._id}>{p.name}</Dropdown.Item>)}
                                                                                    </Dropdown.Menu>
                                                                                </Dropdown>
                                                                            </div>
                                                                            {/* Footer */}
                                                                            <div className="d-flex align-items-center pt-1 mt-1 border-top" onClick={(e) => e.stopPropagation()}>
                                                                                {isMoving && <span className="small text-danger fw-bold">PICKED UP</span>}
                                                                                <Button variant="outline-secondary" size="sm" className="border-0 px-1 py-0 ms-auto" style={{ fontSize: '0.6rem' }} onClick={(e) => { e.stopPropagation(); copyJury(s); }}>📋 Copy</Button>
                                                                            </div>
                                                                        </div>
                                                                    ) : (
                                                                        movingId && <div className="text-center text-success small fw-bold">CLICK TO MOVE HERE</div>
                                                                    )}
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </Table>
                                    </div>
                                </Card>
                            </div>
                        ))}
                    </div>
                )}

                {viewMode === 'summary' && (
                    <div className="d-flex flex-column gap-4">
                        {/* Professor Participation Recap */}
                        <div className="mb-4">
                            <h5 className="fw-bold mb-3 d-flex align-items-center">
                                <span className="badge bg-dark me-2">📊</span>
                                Professor Participation Summary
                            </h5>
                            <Card className="border-0 shadow-sm overflow-hidden">
                                <Table bordered hover size="sm" className="mb-0 text-center">
                                    <thead className="table-dark small">
                                        <tr>
                                            <th className="text-start ps-3">Professor Name</th>
                                            <th>Chủ tịch (PR)</th>
                                            <th>GVHD (SV)</th>
                                            <th>Phản biện (EX)</th>
                                            <th className="bg-primary">Total Participation</th>
                                        </tr>
                                    </thead>
                                    <tbody className="small">
                                        {professorStats.list.filter(p => p.total > 0).map(p => (
                                            <tr key={p.name}>
                                                <td className="text-start ps-3 fw-bold align-middle">{p.name}</td>
                                                <td className="align-middle"><Badge bg="light" text="dark" pill className="border">{p.principal}</Badge></td>
                                                <td className="align-middle"><Badge bg="light" text="dark" pill className="border">{p.supervisor}</Badge></td>
                                                <td className="align-middle"><Badge bg="light" text="dark" pill className="border">{p.examinator}</Badge></td>
                                                <td className="align-middle text-primary fw-bold" style={{ fontSize: '1rem' }}>{p.total}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </Table>
                            </Card>
                        </div>

                        {[...new Set(schedules.map(s => new Date(s.startTime).toLocaleDateString()))].sort((a, b) => new Date(a) - new Date(b)).map(date => {
                            const daySchedules = schedules.filter(s => new Date(s.startTime).toLocaleDateString() === date);
                            const rooms = [...new Set(daySchedules.map(s => s.room))].sort();

                            return (
                                <div key={date} className="mb-4">
                                    <h5 className="fw-bold mb-3 d-flex align-items-center">
                                        <span className="badge bg-primary me-2">{date}</span>
                                        Jury Committee Roster
                                    </h5>
                                    <Card className="border-0 shadow-sm overflow-hidden">
                                        <Table bordered hover size="sm" className="mb-0">
                                            <thead className="table-dark">
                                                <tr className="small text-center">
                                                    <th style={{ width: '150px' }}>Room</th>
                                                    <th className="text-start ps-3">Jury Committee (Principal | SV | EX)</th>
                                                    <th style={{ width: '120px' }}>Series Size</th>
                                                </tr>
                                            </thead>
                                            <tbody className="small">
                                                {rooms.map(room => {
                                                    const roomSchedules = daySchedules.filter(s => s.room === room)
                                                        .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));

                                                    const committees = [];
                                                    roomSchedules.forEach(s => {
                                                        const juryKey = `${s.principal?._id}-${s.supervisor?._id}-${s.examinator?._id}`;
                                                        if (committees.length > 0 && committees[committees.length - 1].key === juryKey) {
                                                            committees[committees.length - 1].count++;
                                                        } else {
                                                            committees.push({
                                                                key: juryKey,
                                                                members: [
                                                                    { id: s.principal?._id, name: s.principal?.name, roleColor: 'text-primary' },
                                                                    { id: s.supervisor?._id, name: s.supervisor?.name, roleColor: 'text-success' },
                                                                    { id: s.examinator?._id, name: s.examinator?.name, roleColor: 'text-secondary' }
                                                                ],
                                                                count: 1
                                                            });
                                                        }
                                                    });

                                                    return committees.map((c, idx) => (
                                                        <tr key={`${room}-${idx}`}>
                                                            {idx === 0 && (
                                                                <td rowSpan={committees.length} className="text-center fw-bold bg-light align-middle border-end">{room}</td>
                                                            )}
                                                            <td className="py-2 text-start ps-3 align-middle">
                                                                <div className="d-flex align-items-center gap-2">
                                                                    <Badge bg="white" text="dark" className="border shadow-sm py-2 px-3">
                                                                        {c.members.map((m, mIdx) => (
                                                                            <React.Fragment key={m.id || mIdx}>
                                                                                <span className={`${m.roleColor} fw-bold`}>
                                                                                    ({c.count}) {m.name || "—"}
                                                                                </span>
                                                                                {mIdx < 2 && <span className="mx-2 text-muted">|</span>}
                                                                            </React.Fragment>
                                                                        ))}
                                                                    </Badge>
                                                                </div>
                                                            </td>
                                                            <td className="text-center align-middle">
                                                                <Badge bg="info" pill className="px-3">
                                                                    {c.count} sessions
                                                                </Badge>
                                                            </td>
                                                        </tr>
                                                    ));
                                                })}
                                            </tbody>
                                        </Table>
                                    </Card>
                                </div>
                            );
                        })}
                    </div>
                )}

                {viewMode !== 'manual' && schedules.length === 0 && !loading && <Alert variant="info" className="text-center mt-4">No schedules planned yet. Click "Run Auto-Planning" to generate schedules!</Alert>}
            </Container>
        </Container>
    );
};

export default Planning;
