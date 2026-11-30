import "./config.js";
import { PrismaClient } from "../generated/client-v4/index.js";

export const prisma = new PrismaClient();
