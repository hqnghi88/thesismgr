const Users2 = require("../models/Users2");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const VALID_ROLES = ['student', 'professor', 'admin'];

const registerUser = async (req, res) => {
  try {
    const { name, email, password, role } = req.body;

    const existingUser = await Users2.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User already exists" });
    }

    console.log("Entered PW:", password);
    const hashedPassword = await bcrypt.hash(password, 10);
    console.log("Stored Hashed PW:", hashedPassword);

    // Create and save new user
    const newUser = new Users2({ name, email, password: hashedPassword, role: role || 'student' });
    await newUser.save();


    res.status(201).json({ message: "User registered successfully" });
  } catch (error) {
    console.error("Register Error:", error.message);
    res.status(500).json({ message: "Server error" });
  }
};

const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    // 1. Check if user exists
    const user = await Users2.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: "User not found" });
    }

    // 2. Compare password with hashed password
    const isMatch = await bcrypt.compare(password, user.password);

    console.log("Entered password:", password);
    console.log("Stored hashed password:", user.password);
    console.log("Password Match:", isMatch);

    if (!isMatch) {
      return res.status(401).json({ message: "Invalid Credentails" });
    }

    // Create JWT Token
    const token = jwt.sign(
      { id: user._id, role: user.role }, // Payload
      process.env.JWT_SECRET,           // Secret key 
      { expiresIn: "1d" }                // expiry
    );


    // 3. If everything is okay
    res.status(200).json({
      message: "Login successful",
      token,                              // this allows the frontend to save the token (in local storage or cookies) 
      user: {                             // use the token to acces protected routes like /api/tasks, /api/dashboard
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role
      }

    });

  } catch (error) {
    console.error("Login Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

const getAllUsers = async (req, res) => {
  try {
    const users = await Users2.find().select('-password');
    res.status(200).json(users);
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const updateUserRole = async (req, res) => {
  try {
    const { role } = req.body;
    if (!['student', 'professor', 'admin'].includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }
    const user = await Users2.findByIdAndUpdate(req.params.id, { role }, { new: true }).select('-password');
    if (!user) return res.status(404).json({ message: "User not found" });
    res.status(200).json(user);
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const deleteUser = async (req, res) => {
  try {
    const userId = req.params.id;
    // Check if user is assigned to any active schedules
    const Schedule = require("../models/Schedule");
    const isBusy = await Schedule.findOne({
      $or: [
        { principal: userId },
        { examinator: userId },
        { supervisor: userId },
        { student: userId }
      ]
    });

    if (isBusy) {
      return res.status(400).json({
        message: "Cannot delete user. They are currently assigned to an active jury schedule. Please Clear All Planned first."
      });
    }

    const user = await Users2.findByIdAndDelete(userId);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.status(200).json({ message: "User deleted successfully" });
  } catch (error) {
    console.error("Delete User Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

const createUser = async (req, res) => {
  try {
    const { name, email, password, role = 'student' } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: "Name is required" });
    }
    if (!email || !String(email).trim()) {
      return res.status(400).json({ message: "Email is required" });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters" });
    }
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existingUser = await Users2.findOne({ email: normalizedEmail });
    if (existingUser) return res.status(400).json({ message: "User already exists" });

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new Users2({
      name: String(name).trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role,
    });
    await newUser.save();
    res.status(201).json({
      message: "User created successfully",
      user: { id: newUser._id, name: newUser.name, email: newUser.email, role: newUser.role },
    });
  } catch (error) {
    console.error("Create User Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

const updateUserAdmin = async (req, res) => {
  try {
    const { name, email, password, role, disabled } = req.body;
    const update = {};

    if (name !== undefined) {
      const trimmedName = String(name).trim();
      if (!trimmedName) return res.status(400).json({ message: "Name cannot be empty" });
      update.name = trimmedName;
    }

    if (email !== undefined) {
      const normalizedEmail = String(email).trim().toLowerCase();
      if (!normalizedEmail) return res.status(400).json({ message: "Email cannot be empty" });
      const duplicate = await Users2.findOne({ email: normalizedEmail, _id: { $ne: req.params.id } });
      if (duplicate) return res.status(400).json({ message: "Email already in use" });
      update.email = normalizedEmail;
    }

    if (password !== undefined && String(password).trim()) {
      if (String(password).length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters" });
      }
      update.password = await bcrypt.hash(password, 10);
    }

    if (role !== undefined) {
      if (!VALID_ROLES.includes(role)) return res.status(400).json({ message: "Invalid role" });
      update.role = role;
    }

    if (typeof disabled === 'boolean') update.disabled = disabled;

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ message: "No valid fields to update" });
    }

    const user = await Users2.findByIdAndUpdate(req.params.id, update, {
      new: true,
      runValidators: true,
    }).select('-password');
    if (!user) return res.status(404).json({ message: "User not found" });

    res.status(200).json(user);
  } catch (error) {
    console.error("Update User Error:", error);
    if (error.name === 'ValidationError' || error.code === 11000) {
      return res.status(400).json({ message: error.message || "Invalid user data" });
    }
    res.status(500).json({ message: "Server error" });
  }
};

const toggleUserDisabled = async (req, res) => {
  try {
    const user = await Users2.findById(req.params.id).select('-password');
    if (!user) return res.status(404).json({ message: "User not found" });
    user.disabled = !user.disabled;
    await user.save();
    res.status(200).json(user);
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const getProfessors = async (req, res) => {
  try {
    // Return professors who can be part of a jury, excluding disabled
    const professors = await Users2.find({
      role: 'professor',
      disabled: { $ne: true }
    }).select('name email').sort({ name: 1 });

    res.status(200).json(professors);
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const deleteUsersByRole = async (req, res) => {
  try {
    const { role } = req.params;
    if (!['student', 'professor'].includes(role)) {
      return res.status(400).json({ message: "Invalid role for bulk delete" });
    }

    const Schedule = require("../models/Schedule");
    const users = await Users2.find({ role });
    const userIds = users.map(u => u._id);

    const isBusy = await Schedule.findOne({
      $or: [
        { principal: { $in: userIds } },
        { examinator: { $in: userIds } },
        { supervisor: { $in: userIds } },
        { student: { $in: userIds } }
      ]
    });

    if (isBusy) {
      return res.status(400).json({
        message: `Cannot delete all ${role}s. Some are assigned to active jury schedules. Please Clear All Planned first.`
      });
    }

    const result = await Users2.deleteMany({ role });
    res.status(200).json({ message: `Successfully deleted ${result.deletedCount} ${role}s` });
  } catch (error) {
    console.error("Bulk Delete Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

module.exports = { registerUser, loginUser, getProfessors, getAllUsers, updateUserRole, deleteUser, createUser, updateUserAdmin, deleteUsersByRole, toggleUserDisabled };




