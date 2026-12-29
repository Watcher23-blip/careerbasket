import connectDB from "@/lib/db";
import { getServerSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import Query from "@/models/Queries";
import User from "@/models/User"; // Required for populate
import AdminTicketClient from "./AdminTicketClient";

export default async function AdminQueriesPage({ searchParams }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  if (session.role !== "admin") redirect("/user");

  const params = await searchParams;
  
  await connectDB();

  // Fetch recent queries and populate user data
  const allQueries = await Query.find()
    .populate('user', 'name email loginId kycStatus')
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();

  // Convert MongoDB objects to plain JSON for the Client Component
  const serializedQueries = JSON.parse(JSON.stringify(allQueries));

  return (
    <AdminTicketClient 
      initialQueries={serializedQueries} 
      initialSelectedId={params.id} 
    />
  );
}