import { AlertCircle, Check, LogOut, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { updateProfile } from '../api';
import { ALLERGEN_OPTIONS, CITIES, type DietType, type UserProfile } from '../types';
import { Badge, Button, Chip, Dialog } from '../ui';

interface ProfileModalProps {
  user: UserProfile;
  onClose: () => void;
  onSaved: (user: UserProfile) => void;
  onLogout: () => void;
}

const DIET_OPTIONS: Array<{ value: DietType; label: string }> = [
  { value: 'veg', label: 'Veg' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Egg' },
  { value: 'nonveg', label: 'Non-veg' },
];

type ProfileFieldErrors = Partial<Record<'name' | 'budget' | 'address', string>>;

const INPUT_CLASS = (hasError: boolean) =>
  `w-full min-h-[44px] rounded-input border bg-surface px-3.5 py-2 text-[16px] sm:text-[15px] text-ink placeholder:text-placeholder transition focus:outline-none focus:ring-2 ${
    hasError
      ? 'border-danger focus:border-danger focus:ring-danger/20'
      : 'border-[#D8CFC5] hover:border-[#B9AEA2] focus:border-brand-700 focus:ring-brand-700/20'
  }`;

export function ProfileModal({ user, onClose, onSaved, onLogout }: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [defaultBudget, setDefaultBudget] = useState(String(user.defaultBudget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({});

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    const errs: ProfileFieldErrors = {};
    const trimmedName = name.trim();
    const budgetNum = Number(defaultBudget);
    if (!trimmedName) errs.name = 'Name is required.';
    else if (trimmedName.length > 100) errs.name = 'Name must be 100 characters or fewer.';

    if (!defaultBudget.trim() || !Number.isFinite(budgetNum) || !Number.isInteger(budgetNum)) {
      errs.budget = 'Enter a whole number between ₹100 and ₹1,00,000.';
    } else if (budgetNum < 100 || budgetNum > 100000) {
      errs.budget = 'Budget must be between ₹100 and ₹1,00,000.';
    }

    if (address.trim().length > 300) {
      errs.address = 'Address must be 300 characters or fewer.';
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    try {
      const updated = await updateProfile({
        name: trimmedName,
        city,
        address: address.trim() || undefined,
        diet,
        allergens,
        defaultBudget: budgetNum,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => !saving && onClose()}
      title="Your safety shield & profile"
      description="Diet and allergen rules are hard-enforced on the server before dishes enter your cart."
      maxWidthClassName="max-w-lg"
    >
      <form onSubmit={handleSave} noValidate className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-input bg-red-50 border border-red-200 px-3 py-2.5 flex items-start gap-2 text-xs font-medium text-danger-text"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-danger" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label htmlFor="profile-name" className="block text-sm font-medium text-ink mb-1">
            Full name
          </label>
          <input
            id="profile-name"
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setFieldErrors((p) => ({ ...p, name: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? 'profile-name-err' : undefined}
            className={INPUT_CLASS(Boolean(fieldErrors.name))}
          />
          {fieldErrors.name && (
            <p id="profile-name-err" className="mt-1 text-[13px] font-medium text-danger-text">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="profile-city" className="block text-sm font-medium text-ink mb-1">
              City
            </label>
            <select
              id="profile-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className={INPUT_CLASS(false)}
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="profile-budget" className="block text-sm font-medium text-ink mb-1">
              Default budget (₹)
            </label>
            <input
              id="profile-budget"
              type="number"
              inputMode="numeric"
              min={100}
              max={100000}
              value={defaultBudget}
              onChange={(e) => {
                setDefaultBudget(e.target.value);
                setFieldErrors((p) => ({ ...p, budget: undefined }));
              }}
              aria-invalid={Boolean(fieldErrors.budget)}
              aria-describedby={fieldErrors.budget ? 'profile-budget-err' : undefined}
              className={`${INPUT_CLASS(Boolean(fieldErrors.budget))} tabular-nums`}
            />
            {fieldErrors.budget && (
              <p id="profile-budget-err" className="mt-1 text-[13px] font-medium text-danger-text">
                {fieldErrors.budget}
              </p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="profile-address" className="block text-sm font-medium text-ink mb-1">
            Delivery address
          </label>
          <input
            id="profile-address"
            type="text"
            autoComplete="street-address"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setFieldErrors((p) => ({ ...p, address: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.address)}
            aria-describedby={fieldErrors.address ? 'profile-address-err' : undefined}
            className={INPUT_CLASS(Boolean(fieldErrors.address))}
          />
          {fieldErrors.address && (
            <p id="profile-address-err" className="mt-1 text-[13px] font-medium text-danger-text">
              {fieldErrors.address}
            </p>
          )}
        </div>

        <fieldset className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <legend className="text-sm font-medium text-ink">Diet</legend>
            <Badge tone="success" dot>
              Hard-enforced
            </Badge>
          </div>
          <div
            role="radiogroup"
            aria-label="Dietary preference"
            className="grid grid-cols-4 gap-1 bg-canvas border border-border p-1 rounded-input"
          >
            {DIET_OPTIONS.map((opt) => {
              const active = diet === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setDiet(opt.value)}
                  className={`min-h-[44px] sm:min-h-[38px] rounded-[9px] text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
                    active
                      ? 'bg-brand-700 text-white shadow-sm'
                      : 'text-muted hover:text-ink hover:bg-surface'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <legend className="text-sm font-medium text-ink">Blocked allergens</legend>
            <Badge tone="danger" dot>
              Hard-enforced
            </Badge>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {ALLERGEN_OPTIONS.map((a) => {
              const active = allergens.includes(a);
              return (
                <Chip
                  key={a}
                  tone={active ? 'danger' : 'neutral'}
                  active={active}
                  icon={
                    active ? (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5 text-muted shrink-0" aria-hidden="true" />
                    )
                  }
                  onClick={() => toggleAllergen(a)}
                  className="capitalize justify-center"
                >
                  {a.replace('_', ' ')}
                </Chip>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-muted hover:text-danger-text transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 rounded"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Log out</span>
          </button>

          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {saving ? 'Saving...' : 'Save profile'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
