import {
  BookUser,
  CalendarCheck,
  Gift,
  Newspaper,
  Star,
  Timer,
} from "lucide-react";
import { Reveal } from "./reveal";
import { Section, SectionHeading } from "./section";

/**
 * The automation suite that shipped with the growth-suite work: guest
 * capture and the Guest Book, welcome rewards and loyalty, review asks
 * with owner alerts, reservation reminders, kitchen-delay alerts and the
 * Monday digest. Every card is a feature the product has today.
 *
 * Wording rules (kept from the product's own policy): reminders are
 * "reminders/messages", never SMS — the SMS provider decision is still
 * open. The review ask goes to every guest the same way; low feedback
 * raises an owner alert, it never changes what the guest is asked.
 */
const AUTOMATIONS = [
  {
    icon: BookUser,
    title: "The Guest Book",
    body: "With a guest's permission, Tableside remembers their name, birthday and what they ordered — so the second visit starts warmer than the first.",
  },
  {
    icon: Gift,
    title: "A reason to come back",
    body: "New guests get a welcome reward, valid 14 days. Every served visit earns loyalty points, credited automatically.",
  },
  {
    icon: Star,
    title: "Reviews, asked at the right moment",
    body: "After dinner, guests are invited to share feedback. A low score reaches you the same night, with an apology already drafted — never after it's already public and cold.",
  },
  {
    icon: CalendarCheck,
    title: "Reservations that remind themselves",
    body: "Guests get a reminder before their booking. A no-show gets a gentle follow-up and a one-tap way to rebook — only for guests who opted in.",
  },
  {
    icon: Timer,
    title: "Kitchen running late? Nobody's left guessing",
    body: "An order that sits too long alerts your kitchen, and the guest's order page says it's taking longer than planned — before they have to wave someone down.",
  },
  {
    icon: Newspaper,
    title: "Your Monday digest",
    body: "Orders, regulars, reviews and anything the AI watchdog flagged — your whole weekend in one short read, every Monday.",
  },
];

export function Automations() {
  return (
    <Section labelledBy="automations-heading">
      <SectionHeading
        id="automations-heading"
        eyebrow="Automations"
        title={
          <>
            Everything after the order,{" "}
            <em className="text-primary">handled.</em>
          </>
        }
        lead="Tableside is the one place for the automations your restaurant runs on — built in, not bolted on."
      />
      <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {AUTOMATIONS.map((item, i) => (
          <li key={item.title}>
            <Reveal delay={(i % 3) * 80} className="h-full">
              <div className="bg-card flex h-full flex-col gap-3 rounded-2xl border p-6 transition-shadow hover:shadow-[var(--shadow-float)]">
                <span className="bg-secondary text-primary flex size-10 items-center justify-center rounded-xl">
                  <item.icon className="size-5" aria-hidden />
                </span>
                <h3 className="text-lg font-semibold tracking-tight">
                  {item.title}
                </h3>
                <p className="text-muted-foreground text-sm">{item.body}</p>
              </div>
            </Reveal>
          </li>
        ))}
      </ul>
    </Section>
  );
}
