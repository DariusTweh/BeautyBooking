import { BookingDetail } from "@/components/booking-detail";
import { AppointmentDrawer } from "@/components/workspace/drawer";

export default async function Appointment({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ date?: string; duration?: string; addon?: string }>;
}) {
  return <AppointmentDrawer><BookingDetail id={(await params).id} professional inDrawer search={await searchParams} /></AppointmentDrawer>;
}
