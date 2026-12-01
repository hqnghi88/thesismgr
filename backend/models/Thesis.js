const mongoose = require("mongoose");

const thesisSchema = new mongoose.Schema(
    {
        student: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Users2",
            required: true,
        },
        supervisor: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Users2",
            required: true,
        },
        semester: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Semester",
            required: true,
        },
        courseCode: {
            type: String,
            trim: true,
        },
        highQuality: {
            type: Boolean,
            default: false,
        },
        title: {
            type: String,
            required: true,
        },
        titleEn: {
            type: String,
        },
        abstract: {
            type: String,
        },
        status: {
            type: String,
            enum: ["submitted", "under_review", "approved", "scheduled", "completed"],
            default: "submitted",
        },
        documentUrl: {
            type: String,
        },
    },
    { timestamps: true }
);

module.exports = mongoose.model("Thesis", thesisSchema);
