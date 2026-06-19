import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import 'dotenv/config';
import path from 'path';
import Stripe from 'stripe';
import { createServer as createViteServer } from 'vite';

import { User, LawyerProfile, HireRequest, Comment, Transaction } from './server/models.js';

const app = express();
const PORT = 3000;

app.use(cors({
  origin: process.env.CLIENT_URL || true,
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use(cookieParser());

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-jwt-key';
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_mock', {
  apiVersion: '2023-10-16',
});

import { MongoMemoryServer } from 'mongodb-memory-server';

let MONGODB_URI = process.env.MONGODB_URI;

mongoose.set('bufferCommands', false);

const connectDB = async () => {
  if (!MONGODB_URI || MONGODB_URI === 'mongodb+srv://...') {
    console.log('Using in-memory MongoDB for preview since MONGODB_URI is unconfigured.');
    const mongoServer = await MongoMemoryServer.create();
    MONGODB_URI = mongoServer.getUri();
  }
  
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB');

    const hashedPassword = await bcrypt.hash('Law&LandAdmin', 10);
    await User.findOneAndUpdate(
      { email: 'advocate@law.com' },
      { fullName: 'Admin Law&Land', role: 'admin', password: hashedPassword, authProvider: 'local' },
      { upsert: true, returnDocument: 'after' }
    );
    console.log('Seeded admin user: advocate@law.com / Law&LandAdmin');
  } catch (err) {
    console.error('MongoDB connection error:', err);
  }
};

const authMiddleware = (req, res, next) => {
  const token = req.cookies.token || req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'Unauthorized' });
  try {
    const dec = jwt.verify(token, JWT_SECRET);
    req.user = dec;
    next();
  } catch (err) {
    res.status(401).json({ message: 'Invalid token' });
  }
};

const verifyRole = (roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) return res.status(403).json({ message: 'Forbidden' });
  next();
};

app.post('/api/auth/register', async (req, res) => {
  try {
    const { fullName, email, password, role } = req.body;
    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ message: 'Email already exists' });
    const authProvider = req.body.authProvider || 'local';
    
    let userRole = role;
    if (userRole === 'admin') userRole = 'user'; // Prevent registering admin via endpoint
    
    let hashedPassword = undefined;
    if (password) {
      hashedPassword = await bcrypt.hash(password, 10);
    }
    
    const user = new User({ fullName, email, password: hashedPassword, role: userRole, authProvider });
    await user.save();
    
    const token = jwt.sign({ id: user._id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { httpOnly: true, secure: true, sameSite: 'none' });
    res.status(201).json({ user, token });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'Invalid credentials' });
    
    if (user.authProvider === 'local' && password) {
      const match = await bcrypt.compare(password, user.password || '');
      if (!match) return res.status(400).json({ message: 'Invalid credentials' });
    }
    
    const token = jwt.sign({ id: user._id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { httpOnly: true, secure: true, sameSite: 'none' });
    res.json({ user, token });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ message: 'Logged out' });
});

import { OAuth2Client } from 'google-auth-library';
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID || '946959917364-jeh8nn3lv3fr155ol84pp13h4dq2j5k1.apps.googleusercontent.com');

app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, role } = req.body;
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID || '946959917364-jeh8nn3lv3fr155ol84pp13h4dq2j5k1.apps.googleusercontent.com',
    });
    const payload = ticket.getPayload();
    if (!payload) return res.status(400).json({ message: 'Invalid Google token' });

    let user = await User.findOne({ email: payload.email });
    let isNewUser = false;
    if (!user) {
      isNewUser = true;

      let userRole = role || 'user';
      if (userRole === 'admin') userRole = 'user';
      
      user = new User({
        fullName: payload.name,
        email: payload.email,
        photoURL: payload.picture,
        role: userRole,
        authProvider: 'google'
      });
      await user.save();
    }

    const token = jwt.sign({ id: user._id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { httpOnly: true, secure: true, sameSite: 'none' });
    res.json({ user, token, isNewUser });

  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/auth/me', authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    res.json({ user });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});
-
app.get('/api/stats', async (req, res) => {
  try {
    const totalLawyers = await LawyerProfile.countDocuments({ isPublished: true });
    const successfulHires = await HireRequest.countDocuments({ status: { $in: ['accepted', 'paid'] } });
    const currentReviews = await Comment.countDocuments();
    res.json({ totalLawyers, successfulHires, currentReviews });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/lawyers/top', async (req, res) => {
  try {
    const topLawyersAgg = await HireRequest.aggregate([
      { $match: { status: { $in: ['accepted', 'paid'] } } },
      { $group: { _id: '$lawyerId', hires: { $sum: 1 } } },
      { $sort: { hires: -1 } },
      { $limit: 3 }
    ]);

    let results = [];
    for (const item of topLawyersAgg) {
      const profile = await LawyerProfile.findOne({ userId: item._id, isPublished: { $ne: false } }).populate('userId');
      if (profile && profile.userId) {
        results.push({ ...profile.toObject(), hiresCount: item.hires });
      }
    }

    // fallback if no hires
    if (results.length < 3) {
      const fallbacks = await LawyerProfile.find({ isPublished: { $ne: false } }).populate('userId').limit(10);
      for (const f of fallbacks) {
        if (f && f.userId && f.userId._id) {
          if (!results.find(r => r.userId && r.userId._id && r.userId._id.toString() === f.userId._id.toString())) {
            results.push({ ...f.toObject(), hiresCount: 0 });
          }
        }
        if (results.length >= 3) break;
      }
    }

    res.json(results);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/lawyers', async (req, res) => {
  try {
    const search = req.query.search;
    const limitParams = req.query.limit ? parseInt(req.query.limit) : 0;
    
    let result = [];

    if (search) {
      const users = await User.find({ fullName: { $regex: search, $options: 'i' }, role: 'lawyer' });
      const userIds = users.map(u => u._id);

      result = await LawyerProfile.find({
        isPublished: { $ne: false },
        $or: [
          { userId: { $in: userIds } },
          { specialization: { $regex: search, $options: 'i' } }
        ]
      })
      .populate('userId')
      .limit(limitParams || 50);
      
    } else {
      result = await LawyerProfile.find({ isPublished: { $ne: false } })
        .populate('userId')
        .limit(limitParams || 50);
    }

    // Filter out profiles with null user (e.g. deleted users)
    result = result.filter(p => p.userId != null);

    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/lawyers/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Lawyer not found' });
    }
    const profile = await LawyerProfile.findOne({ userId: req.params.id }).populate('userId');
    if (!profile || !profile.userId) {
      return res.status(404).json({ message: 'Lawyer not found' });
    }
    res.json(profile);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/comments/lawyer/:lawyerId', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.lawyerId)) {
      return res.status(404).json({ message: 'Invalid lawyer ID' });
    }
    const comments = await Comment.find({ lawyerId: req.params.lawyerId }).populate('userId', 'fullName photoURL');
    res.json(comments);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/user/hiring-history', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const hires = await HireRequest.find({ clientId: req.user.id }).populate('lawyerId', 'fullName photoURL email');
    res.json(hires);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/user/profile', authMiddleware, async (req, res) => {
  try {
    const { fullName, photoURL } = req.body;
    const user = await User.findByIdAndUpdate(req.user.id, { fullName, photoURL }, { returnDocument: 'after' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/user/comments', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const comments = await Comment.find({ userId: req.user.id }).populate('lawyerId', 'fullName photoURL');
    res.json(comments);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/user/comments/:id', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const comment = await Comment.findOneAndUpdate(
      { _id: req.params.id, userId: req.user.id },
      { text: req.body.text },
      { returnDocument: 'after' }
    );
    res.json(comment);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/user/comments/:id', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const comment = await Comment.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
    if (comment && comment.hireRequestId) {
      await HireRequest.findByIdAndUpdate(comment.hireRequestId, { isReviewed: false });
    }
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/user/hire', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const { lawyerId, fee } = req.body;
    const reqh = new HireRequest({ clientId: req.user.id, lawyerId, fee });
    await reqh.save();
    res.status(201).json(reqh);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/user/comment', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const { lawyerId, text, hireRequestId, rating } = req.body;
    const hireRequest = await HireRequest.findOne({ _id: hireRequestId, clientId: req.user.id, lawyerId, status: 'paid' });
    if (!hireRequest) {
      return res.status(403).json({ message: 'You can only comment on lawyers for paid hiring requests.' });
    }
    if (hireRequest.isReviewed) {
      return res.status(400).json({ message: 'You have already reviewed this hiring request.' });
    }
    
    const comment = new Comment({ userId: req.user.id, lawyerId, text, hireRequestId, rating });
    await comment.save();
    
    hireRequest.isReviewed = true;
    await hireRequest.save();

    res.status(201).json(comment);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/payment/create-intent', authMiddleware, verifyRole(['user']), async (req, res) => {
  try {
    const { hireId } = req.body;
    const hire = await HireRequest.findOne({ _id: hireId, clientId: req.user.id });
    if (!hire) return res.status(404).json({ message: 'Not found' });
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(hire.fee * 100),
      currency: 'usd',
      metadata: { hireId: hire._id.toString() }
    }).catch(e => ({ client_secret: 'dummy_secret_for_test', id: 'pi_test_' + Date.now() }));
    
    res.json({ clientSecret: paymentIntent.client_secret, paymentIntentId: paymentIntent.id });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/payment/confirm', authMiddleware, verifyRole(['user']), async (req, res) => {
    try {
        const { hireId, transactionId } = req.body;
        const hire = await HireRequest.findOneAndUpdate({ _id: hireId, clientId: req.user.id }, { status: 'paid', transactionId }, { returnDocument: 'after' });
        if (hire) {
            const tx = new Transaction({ hiringId: hireId, amount: hire.fee });
            await tx.save();
        }
        res.json(hire);
    } catch(err){
        res.status(500).json({message: err.message});
    }
});


app.get('/api/lawyer/hiring-history', authMiddleware, verifyRole(['lawyer']), async (req, res) => {
  try {
    const hires = await HireRequest.find({ lawyerId: req.user.id }).populate('clientId', 'fullName email photoURL');
    res.json(hires);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/lawyer/hire/:id/status', authMiddleware, verifyRole(['lawyer']), async (req, res) => {
  try {
    const { status } = req.body;
    const hire = await HireRequest.findOneAndUpdate(
      { _id: req.params.id, lawyerId: req.user.id },
      { status },
      { returnDocument: 'after' }
    );
    res.json(hire);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/lawyer/profile', authMiddleware, verifyRole(['lawyer']), async (req, res) => {
  try {
    const profile = await LawyerProfile.findOne({ userId: req.user.id });
    res.json(profile);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/lawyer/profile', authMiddleware, verifyRole(['lawyer']), async (req, res) => {
  try {
    const { specialization, bio, hourlyRate, isAvailable } = req.body;
    let profile = await LawyerProfile.findOne({ userId: req.user.id });
    if (profile) {
      if (specialization !== undefined) profile.specialization = specialization;
      if (bio !== undefined) profile.bio = bio;
      if (hourlyRate !== undefined) profile.hourlyRate = Number(hourlyRate);
      if (isAvailable !== undefined) profile.isAvailable = isAvailable;
    } else {
      profile = new LawyerProfile({
        userId: req.user.id,
        specialization,
        bio,
        hourlyRate: Number(hourlyRate),
        isAvailable
      });
    }
    await profile.save();
    res.json(profile);
  } catch (err) {
    console.error('Failed to update lawyer profile:', err);
    res.status(500).json({ message: err.message });
  }
});


app.get('/api/admin/users', authMiddleware, verifyRole(['admin']), async (req, res) => {
  try {
    const users = await User.find({});
    res.json(users);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/admin/users/:id/role', authMiddleware, verifyRole(['admin']), async (req, res) => {
  try {
    const { role } = req.body;
    const user = await User.findByIdAndUpdate(req.params.id, { role }, { returnDocument: 'after' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/admin/users/:id', authMiddleware, verifyRole(['admin']), async (req, res) => {
  try {
    await User.findByIdAndDelete(req.params.id);
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/admin/transactions', authMiddleware, verifyRole(['admin']), async (req, res) => {
  try {
    const txs = await Transaction.find().populate({
      path: 'hiringId',
      populate: { path: 'clientId lawyerId', select: 'email fullName' }
    });
    res.json(txs);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get('/api/admin/analytics', authMiddleware, verifyRole(['admin']), async (req, res) => {
  try {
    const totalUsers = await User.countDocuments({ role: 'user' });
    const totalLawyers = await User.countDocuments({ role: 'lawyer' });
    const totalHires = await HireRequest.countDocuments();
    const result = await Transaction.aggregate([{ $group: { _id: null, total: { $sum: '$amount' } } }]);
    const totalRevenue = result.length > 0 ? result[0].total : 0;
    
    res.json({ totalUsers, totalLawyers, totalHires, totalRevenue });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

async function startServer() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/lawyer_directory');
    console.log('Connected to MongoDB');

    app.listen(PORT, () => {
      console.log(`Backend API Server running on http://localhost:${PORT}`);
    });
    
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();