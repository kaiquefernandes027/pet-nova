export type Role = 'RESIDENT' | 'MODERATOR' | 'ADMIN';
export type User = { id: string; email: string; displayName: string; roles: { role: Role }[]; verifiedAt: string };
export type PetType = 'LOST' | 'FOUND' | 'ADOPTION';
export type PetStatus = 'DRAFT' | 'IN_REVIEW' | 'ACTIVE' | 'RESERVED' | 'REUNITED' | 'ADOPTED' | 'CLOSED' | 'EXPIRED' | 'REJECTED' | 'HIDDEN';
export type Area = { id: string; name: string; city: string; publicLat?: number; publicLng?: number; active?: boolean };
export type ImageRef = { id: string; caption?: string | null };
export type Pet = {
  publicCode: string; type: PetType; status: PetStatus; species: 'DOG' | 'CAT'; name: string | null; eventDate?: string;
  sex?: string | null; size?: string | null; color?: string; breed?: string | null; traits?: string[];
  description?: string | null; behavior?: string | null; identification?: string | null; custodyStatus?: string | null;
  estimatedAge?: string | null; vaccinationStatus?: string | null; neuterStatus?: string | null; conditions?: string | null; publicOwnerName?: string | null;
  images: ImageRef[]; updatedAt: string; neighborhood: Area | null;
};
export type Reunion = { id: string; confirmedAt: string | null; declaredById: string };
export type OwnPet = Pet & {
  id: string; neighborhoodId: string; reviewDueAt: string | null; publishedAt: string | null; privateNotes: string | null;
  reviews: { action: string; reason: string }[]; _count?: { sightings: number; applications: number };
  reunionsLost?: Reunion[]; reunionsFound?: Reunion[];
};
export type Listing<T> = { items: T[]; page: number; limit: number; total: number };
export type ReportTarget = { kind: 'PUBLICATION' | 'USER' | 'MESSAGE'; id: string };
