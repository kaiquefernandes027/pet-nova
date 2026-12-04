import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { pageQuery, text, uuid } from '../core/http';

export const optionalText = (max: number) => text(1, max).nullable().optional();
export const species = z.enum(['DOG', 'CAT']);
export const sex = z.enum(['MALE', 'FEMALE']);
export const size = z.enum(['SMALL', 'MEDIUM', 'LARGE']);
export const dateOnly = z.iso.date().transform((value) => new Date(value + 'T00:00:00Z'));
export const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
export const color = z.enum(['BLACK', 'WHITE', 'BROWN', 'GRAY', 'GOLDEN', 'MULTICOLOR', 'OTHER']);
const condition = z.enum(['YES', 'NO', 'UNKNOWN']);
export const publicCode = z.string().regex(/^PN-[A-F0-9]{12}$/);
export const publicationInput = z.strictObject({
  type: z.enum(['LOST', 'FOUND', 'ADOPTION']), species, name: optionalText(60),
  sex: sex.nullable().optional(), size: size.nullable().optional(), color, breed: optionalText(75),
  traits: z.array(text(1, 90)).max(8).default([]), neighborhoodId: uuid,
  eventDate: dateOnly.optional(), description: optionalText(2000), behavior: optionalText(600),
  identification: z.enum(['COLLAR', 'MICROCHIP_DECLARED', 'BOTH', 'NONE']).nullable().optional(),
  custodyStatus: z.enum(['SIGHTED', 'IN_CARE', 'RETURNED', 'OTHER']).nullable().optional(), privateNotes: optionalText(1000),
  estimatedAge: optionalText(90), vaccinationStatus: condition.nullable().optional(), neuterStatus: condition.nullable().optional(),
  conditions: optionalText(800), publicOwnerName: optionalText(90), responsible: z.boolean().optional(),
  uploadIds: z.array(uuid).max(5).default([]).transform((ids) => [...new Set(ids)]),
});
export type PublicationData = z.output<typeof publicationInput>;
export class PublicationDto extends createZodDto(publicationInput) {}
export class CatalogQuery extends createZodDto(z.strictObject({
  ...pageQuery, q: text(1, 100).optional(), type: z.enum(['LOST', 'FOUND', 'ADOPTION']).optional(), species: species.optional(),
  sex: sex.optional(), size: size.optional(), color: color.optional(), neighborhoodId: uuid.optional(),
  from: dateOnly.optional(), to: dateOnly.optional(), status: z.enum(['ACTIVE', 'RESERVED', 'REUNITED', 'ADOPTED', 'CLOSED', 'EXPIRED', 'RESOLVED']).optional(),
  sort: z.enum(['recent', 'relevance']).default('recent'),
}).refine(({ from, to }) => !from || !to || from <= to, { message: 'O período está invertido.' })) {}
export class ReasonDto extends createZodDto(z.strictObject({ reason: text(5, 600) })) {}
export class SubmitDto extends createZodDto(z.strictObject({ photoException: optionalText(500) })) {}
export class CloseDto extends createZodDto(z.strictObject({ reason: text(5, 600), keepPublic: z.boolean().default(false) })) {}
export const colors = {
  BLACK: 'preto', WHITE: 'branco', BROWN: 'marrom', GRAY: 'cinza', GOLDEN: 'caramelo', MULTICOLOR: 'multicolorido', OTHER: 'outra cor',
} as const;
