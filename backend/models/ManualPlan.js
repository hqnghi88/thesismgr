const mongoose = require("mongoose");

const committeeSchema = new mongoose.Schema(
    {
        courseCode: {
            type: String,
            trim: true,
            default: "",
        },
        room: {
            type: String,
            default: "",
        },
        principal: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Users2",
        },
        examinator: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Users2",
        },
        supervisor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Users2",
        },
        thesisIds: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Thesis",
            },
        ],
    },
    { _id: true }
);

const sessionSchema = new mongoose.Schema(
    {
        session: {
            type: String,
            enum: ["Sang", "Chieu"],
            required: true,
        },
        committees: [committeeSchema],
    },
    { _id: true }
);

const daySchema = new mongoose.Schema(
    {
        date: {
            type: Date,
            required: true,
        },
        sessions: [sessionSchema],
    },
    { _id: true }
);

const manualPlanSchema = new mongoose.Schema(
    {
        semester: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Semester",
            required: true,
            unique: true,
        },
        days: [daySchema],
        unassignedThesisIds: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Thesis",
            },
        ],
    },
    { timestamps: true }
);

module.exports = mongoose.model("ManualPlan", manualPlanSchema);
