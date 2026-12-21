import { RobotLogs } from "@/components/robot-logs/viewer";
import { requirePageUser } from "@/lib/work-auth";
import "@/components/robot-logs/logs.css";
export default async function RobotLogsPage() {
  const user = await requirePageUser();
  return <RobotLogs canDelete={user.role === "admin"} />;
}
