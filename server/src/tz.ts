/**
 * Imported first by every entry point. All "today", week and period-time
 * logic uses local time, so pin the zone to the college's (IST by default)
 * instead of whatever the host runs in (UTC on most cloud hosts).
 */
process.env.TZ = process.env.APP_TZ ?? "Asia/Kolkata";
