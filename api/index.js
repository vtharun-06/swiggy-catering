// Vercel entry point: the whole Express app runs as one serverless function (demo mode, data in /tmp).
import { createApp } from "../server.js";

const { app } = createApp();
export default app;
