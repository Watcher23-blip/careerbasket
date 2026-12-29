"use server";
import connectDB from "@/lib/db";
import Query from "@/models/Queries";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireAuth } from "@/lib/auth";

export async function createTicket(formData) {
  const auth = await requireAuth(["user", "admin"]);
  if (!auth.ok) throw new Error(auth.error);

  await connectDB();
  const userId = auth.session.userId;

  const subject = formData.get("subject");
  const category = formData.get("category");
  const message = formData.get("message");

  const newTicket = await Query.create({
    user: userId, // Fixed: Matches schema field 'user'
    subject,
    category,
    messages: [{ sender: 'user', text: message }]
  });

  revalidatePath("/user/queries");
  redirect(`/user/queries?id=${newTicket._id}`);
}

export async function sendMessage(queryId, text) {
  const auth = await requireAuth(["user", "admin"]);
  if (!auth.ok) throw new Error(auth.error);

  await connectDB();
  const query = await Query.findById(queryId).select("user").lean();
  if (!query) throw new Error("Ticket not found");

  if (auth.session.role !== "admin" && query.user?.toString() !== auth.session.userId) {
    throw new Error("Forbidden: You do not own this ticket.");
  }

  await Query.findByIdAndUpdate(queryId, {
    $push: { messages: { sender: "user", text, timestamp: new Date() } },
    $set: { status: "open" }
  });
  revalidatePath("/user/queries");
}

export async function adminReply(queryId, text) {
  const auth = await requireAdmin();
  if (!auth.ok) throw new Error(auth.error);

  await connectDB();

  await Query.findByIdAndUpdate(queryId, {
    $push: {
      messages: { sender: "admin", text, timestamp: new Date() }
    },
    $set: { status: "in-progress" }
  });

  revalidatePath("/admin/queries");
}

export async function updateTicketStatus(queryId, status) {
  const auth = await requireAdmin();
  if (!auth.ok) return { success: false, error: auth.error };

  const allowedStatuses = ["open", "closed", "in-progress"];
  if (!allowedStatuses.includes(status)) {
    return { success: false, error: "Invalid ticket status." };
  }

  await connectDB();

  await Query.findByIdAndUpdate(queryId, {
    $set: { status: status } // Uses the status passed from the client (e.g., 'closed')
  });

  revalidatePath("/admin/queries");
  revalidatePath("/user/queries");

  return { success: true }; // Return a success object for the client toast
}