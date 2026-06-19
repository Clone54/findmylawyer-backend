import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: false }, // optional for Google Auth
  role: { type: String, enum: ['user', 'lawyer', 'admin'], default: 'user' },
  photoURL: { type: String, default: 'https://i.ibb.co/VvzPM5v/default-avatar.png' },
  authProvider: { type: String, default: 'local' }, // local or google
}, { timestamps: true });

export const User = mongoose.model('User', userSchema);

const lawyerProfileSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  specialization: { type: String, required: true },
  bio: { type: String, required: true },
  hourlyRate: { type: Number, required: true },
  isAvailable: { type: Boolean, default: true },
  isPublished: { type: Boolean, default: true },
}, { timestamps: true });

export const LawyerProfile = mongoose.model('LawyerProfile', lawyerProfileSchema);

const hireRequestSchema = new mongoose.Schema({
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  lawyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // The user representing the lawyer
  status: { type: String, enum: ['pending', 'accepted', 'rejected', 'paid'], default: 'pending' },
  requestDate: { type: Date, default: Date.now },
  fee: { type: Number, required: true },
  transactionId: { type: String }, // after payment
  isReviewed: { type: Boolean, default: false },
}, { timestamps: true });

export const HireRequest = mongoose.model('HireRequest', hireRequestSchema);

const commentSchema = new mongoose.Schema({
  lawyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  hireRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'HireRequest' },
  text: { type: String, required: true },
  rating: { type: Number },
}, { timestamps: true });

export const Comment = mongoose.model('Comment', commentSchema);

const transactionSchema = new mongoose.Schema({
  hiringId: { type: mongoose.Schema.Types.ObjectId, ref: 'HireRequest', required: true },
  amount: { type: Number, required: true },
  date: { type: Date, default: Date.now },
});

export const Transaction = mongoose.model('Transaction', transactionSchema);
