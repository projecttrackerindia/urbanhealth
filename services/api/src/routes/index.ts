import type { FastifyPluginAsync } from 'fastify';
import { authRoutes } from './auth.js';
import { customerRoutes } from './customer.js';
import { bookingRoutes } from './bookings.js';
import { paymentRoutes } from './payments.js';
import { supportRoutes } from './support.js';
import { fileRoutes } from './files.js';
import { hospitalRoutes } from './hospital.js';
import { deskRoutes } from './desk.js';
import { doctorRoutes } from './doctor.js';
import { labRoutes } from './lab.js';
import { adminRoutes } from './admin.js';

export const registerRoutes: FastifyPluginAsync = async (app) => {
  for (const r of [authRoutes, customerRoutes, bookingRoutes, paymentRoutes, supportRoutes, fileRoutes, hospitalRoutes, deskRoutes, doctorRoutes, labRoutes, adminRoutes]) {
    await app.register(r);
  }
};
