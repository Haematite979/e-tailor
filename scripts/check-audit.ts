import { PrismaClient } from "@prisma/client"

const p = new PrismaClient()
const rows = await p.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 3 })
console.log(JSON.stringify(rows.map((x) => ({ action: x.action, phone: (x.meta as { phone?: string })?.phone }))))
const ngozi = await p.user.findUnique({ where: { phone: "+2348012345678" }, select: { roles: true } })
console.log("ngozi roles:", JSON.stringify(ngozi?.roles))
await p.$disconnect()
