import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";

const prisma = new PrismaClient();

async function main() {
  const owner = await prisma.user.create({
    data: {
      email: "owner@bellestudio.tn",
      passwordHash: await argon2.hash("DemoPassword123!", { type: argon2.argon2id }),
      firstName: "Nour",
      lastName: "Belhaj",
    },
  });

  const business = await prisma.business.create({
    data: {
      slug: "belle-studio",
      name: "Belle Studio",
      type: "BEAUTY_SALON",
      description: "A modern beauty studio in the heart of Tunis.",
      phone: "+216 20 000 000",
      email: "contact@bellestudio.tn",
      timezone: "Africa/Tunis",
      defaultCurrency: "TND",
      locale: "ar",
      supportedLocales: ["ar", "fr", "en"],
      status: "TRIAL",
      publishedAt: new Date(),
      bookingRules: {
        create: { minAdvanceMinutes: 120, maxAdvanceDays: 60, slotIntervalMinutes: 30, cancellationDeadlineMin: 720 },
      },
    },
  });

  const location = await prisma.location.create({
    data: { businessId: business.id, name: "Belle Studio — Centre Ville", address: "12 Rue de Marseille", city: "Tunis", country: "TN" },
  });

  await prisma.businessMember.create({ data: { userId: owner.id, businessId: business.id, role: "OWNER" } });

  const hairCategory = await prisma.serviceCategory.create({ data: { businessId: business.id, name: "Hair", sortOrder: 1 } });
  const nailsCategory = await prisma.serviceCategory.create({ data: { businessId: business.id, name: "Nails", sortOrder: 2 } });

  const [haircut, blowDry, coloring] = await Promise.all([
    prisma.service.create({ data: { businessId: business.id, categoryId: hairCategory.id, name: "Haircut", durationMinutes: 45, price: 35, currency: "TND" } }),
    prisma.service.create({ data: { businessId: business.id, categoryId: hairCategory.id, name: "Blow Dry", durationMinutes: 45, price: 30, currency: "TND" } }),
    prisma.service.create({ data: { businessId: business.id, categoryId: hairCategory.id, name: "Hair Coloring", durationMinutes: 120, price: 120, currency: "TND", bufferAfterMinutes: 15 } }),
  ]);
  const manicure = await prisma.service.create({ data: { businessId: business.id, categoryId: nailsCategory.id, name: "Manicure", durationMinutes: 40, price: 25, currency: "TND" } });

  const sarah = await prisma.employee.create({
    data: { businessId: business.id, locationId: location.id, firstName: "Sarah", lastName: "Trabelsi", role: "Senior Stylist" },
  });
  const amel = await prisma.employee.create({
    data: { businessId: business.id, locationId: location.id, firstName: "Amel", lastName: "Gharbi", role: "Nail Technician" },
  });

  await prisma.employeeService.createMany({
    data: [
      { employeeId: sarah.id, serviceId: haircut.id },
      { employeeId: sarah.id, serviceId: blowDry.id },
      { employeeId: sarah.id, serviceId: coloring.id },
      { employeeId: amel.id, serviceId: manicure.id },
    ],
  });

  // Mon–Fri, 09:00–13:00 & 14:00–18:00, for both employees.
  for (const employee of [sarah, amel]) {
    for (let weekday = 1; weekday <= 5; weekday++) {
      await prisma.workingSchedule.createMany({
        data: [
          { employeeId: employee.id, weekday, startTime: "09:00", endTime: "13:00" },
          { employeeId: employee.id, weekday, startTime: "14:00", endTime: "18:00" },
        ],
      });
    }
  }

  await prisma.customer.createMany({
    data: [
      { businessId: business.id, firstName: "Mariem", lastName: "Ben Salah", phone: "+21620111111" },
      { businessId: business.id, firstName: "Yassine", lastName: "Khemiri", phone: "+21620222222" },
    ],
  });

  console.log("Seeded Belle Studio:", business.slug);
}

main().finally(() => prisma.$disconnect());
