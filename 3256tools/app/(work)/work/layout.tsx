import { redirect } from "next/navigation";
import { getWorkUser, getWorkAccess } from "@/lib/work-auth";
import { getWork } from "@/lib/work-data";
import { WorkProvider } from "@/components/work/work-provider";
import { WorkWorkspace } from "@/components/work/workspace";
export default async function WorkLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getWorkUser();
  if (!user) redirect("/work/login");
  const [snapshot, access] = await Promise.all([getWork(user), getWorkAccess()]);
  return (
    <WorkProvider snapshot={snapshot} user={user} access={access}>
      <WorkWorkspace />
      {children}
    </WorkProvider>
  );
}
