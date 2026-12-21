export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
}

export interface CreateEvalUserInput {
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number;
}

export interface CreatedTokenResult {
  token: string;
  user: AuthUser;
  expiresAt: Date;
}
