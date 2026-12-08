import { z } from "zod";

export const passwordVaultSearchSchema = z.object({
  companyId: z.uuid().optional(),
  equipmentId: z.uuid().optional(),
  ticketId: z.uuid().optional(),
});
