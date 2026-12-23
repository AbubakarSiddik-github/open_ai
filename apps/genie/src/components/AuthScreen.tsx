import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Leaf,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, login, setStoredToken, signup } from '../api';
import { ALLERGEN_OPTIONS, CITIES, type DietType, type UserProfile } from '../types';
import { BrandMark, Button, Chip, FoodTile } from '../ui';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile) => void;
}

type AuthMode = 'signup' | 'login';
type SignupStep = 1 | 2;

type FieldKey = 'name' | 'email' | 'password' | 'budget' | 'city' | 'address';
type FieldErrors = Partial<Record<FieldKey, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DIET_OPTIONS: Array<{ value: DietType; label: string }> = [
  { value: 'veg', label: 'Veg' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Egg' },
  { value: 'nonveg', label: 'Non-veg' },
];

const TRUST_POINTS = [
  {
    icon: ShieldAlert,
    title: 'Allergen-safe',
    mobileTitle: 'Allergen-safe',
    description: 'Hard-blocked in code before a dish ever touches your cart.',
  },
  {
    icon: Leaf,
    title: 'Diet-safe',
    mobileTitle: 'Diet-safe',
    description: 'Veg, Jain, egg, or non-veg rules enforced on every order.',
  },
  {
    icon: CheckCircle2,
    title: 'Confirm-before-pay',
    mobileTitle: 'Confirm first',
    description: 'Preview totals and ETA first — nothing places without your yes.',
  },
] as const;

const DECORATIVE_TILES = [
  { cuisine: 'South Indian', label: 'South Indian' },
  { cuisine: 'Biryani', label: 'Biryani' },
  { cuisine: 'North Indian', label: 'Tandoor' },
  { cuisine: 'Chinese', label: 'Noodles' },
  { cuisine: 'Street Food', label: 'Chaat' },
  { cuisine: 'Healthy', label: 'Bowls' },
  { cuisine: 'Desserts', label: 'Sweets' },
  { cuisine: 'Seafood', label: 'Coastal' },
] as const;

function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
  barClass: string;
  textClass: string;
} {
  if (!password) {
    return {
      score: 0,
      label: '',
      hint: 'Use at least 8 characters with letters and numbers.',
      barClass: 'bg-border',
      textClass: 'text-muted',
    };
  }
  if (password.length < 8) {
    return {
      score: 1,
      label: 'Too short',
      hint: `Add ${8 - password.length} more character${8 - password.length === 1 ? '' : 's'} (min 8).`,
      barClass: 'bg-danger',
      textClass: 'text-danger-text',
    };
  }

  let points = 1;
  if (password.length >= 12) points += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1;
  if (/\d/.test(password) || /[^A-Za-z0-9]/.test(password)) points += 1;

  if (points <= 2) {
    return {
      score: 2,
      label: 'Fair',
      hint: 'Add uppercase letters, numbers, or symbols to strengthen it.',
      barClass: 'bg-[#D97706]',
      textClass: 'text-warning',
    };
  }
  if (points === 3) {
    return {
      score: 3,
      label: 'Good',
      hint: 'Solid password. Longer passphrases are even safer.',
      barClass: 'bg-success-fill',
      textClass: 'text-[#065F46]',
    };
  }
  return {
    score: 4,
    label: 'Strong',
    hint: 'Great password strength.',
    barClass: 'bg-success-fill',
    textClass: 'text-[#065F46]',
  };
}

function isEmailExistsError(err: unknown): boolean {
  if (err instanceof ApiError && (err.status === 409 || err.code === 'email_exists')) {
    return true;
  }
  if (err instanceof Error && /already exists|email_exists/i.test(err.message)) {
    return true;
  }
  return false;
}

const INPUT_BASE =
  'w-full min-h-[44px] rounded-input border bg-surface px-3.5 py-2 text-[16px] sm:text-[15px] leading-snug text-ink placeholder:text-placeholder transition focus:outline-none focus:ring-2 focus:ring-brand-700/25 focus:border-brand-700 disabled:bg-canvas disabled:text-muted';

function inputClass(hasError: boolean, extra = ''): string {
  return `${INPUT_BASE} ${
    hasError
      ? 'border-danger focus:border-danger focus:ring-danger/20'
      : 'border-[#D8CFC5] hover:border-[#B9AEA2]'
  } ${extra}`;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signup');
  const [step, setStep] = useState<SignupStep>(1);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState('500');
  const [city, setCity] = useState<string>('Bengaluru');
  const [address, setAddress] = useState('');

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [emailExistsConflict, setEmailExistsConflict] = useState(false);
  const [loading, setLoading] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const errorAlertRef = useRef<HTMLDivElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const hasMountedRef = useRef(false);
  const lastStepChangeRef = useRef(0);

  const strength = getPasswordStrength(password);

  // Move focus to step heading and scroll card heading into view on step changes
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    if (mode !== 'signup' || lastStepChangeRef.current === 0) return;
    stepHeadingRef.current?.focus({ preventScroll: true });
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [step, mode]);

  // Scroll error alert into view when it appears
  useEffect(() => {
    if (!formError) return;
    errorAlertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [formError, emailExistsConflict]);

  const clearFieldError = (key: FieldKey) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const changeStep = (nextStep: SignupStep) => {
    lastStepChangeRef.current += 1;
    setStep(nextStep);
  };

  const switchMode = (nextMode: AuthMode, options?: { focusPassword?: boolean }) => {
    if (loading) return;
    setMode(nextMode);
    setStep(1);
    setFieldErrors({});
    setFormError('');
    setEmailExistsConflict(false);
    setShowPassword(false);
    if (options?.focusPassword) {
      window.setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 40);
    }
  };

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const validateStep1 = (): FieldErrors => {
    const errs: FieldErrors = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      errs.name = 'Enter your full name.';
    } else if (trimmedName.length > 100) {
      errs.name = 'Name must be 100 characters or fewer.';
    }

    if (!trimmedEmail) {
      errs.email = 'Enter your email address.';
    } else if (!EMAIL_RE.test(trimmedEmail)) {
      errs.email = 'Enter a valid email address (for example, you@example.com).';
    }

    if (!password) {
      errs.password = 'Create a password.';
    } else if (password.length < 8) {
      errs.password = 'Password must be at least 8 characters.';
    }

    return errs;
  };

  const validateStep2 = (): FieldErrors => {
    const errs: FieldErrors = {};
    const budgetNum = Number(defaultBudget);

    if (!defaultBudget.trim() || !Number.isFinite(budgetNum) || !Number.isInteger(budgetNum)) {
      errs.budget = 'Enter a whole number budget between ₹100 and ₹10,000.';
    } else if (budgetNum < 100 || budgetNum > 10000) {
      errs.budget = 'Budget must be between ₹100 and ₹10,000.';
    }

    if (!CITIES.includes(city as (typeof CITIES)[number])) {
      errs.city = 'Choose one of the 6 supported cities.';
    }

    if (address.trim().length > 300) {
      errs.address = 'Address must be 300 characters or fewer.';
    }

    return errs;
  };

  const validateLogin = (): FieldErrors => {
    const errs: FieldErrors = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      errs.email = 'Enter your email address.';
    } else if (!EMAIL_RE.test(trimmedEmail)) {
      errs.email = 'Enter a valid email address.';
    }

    if (!password) {
      errs.password = 'Enter your password.';
    }

    return errs;
  };

  const handleNextStep = () => {
    if (loading) return;
    setFormError('');
    setEmailExistsConflict(false);
    const errs = validateStep1();
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    changeStep(2);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setFormError('');
    setEmailExistsConflict(false);

    if (mode === 'signup' && step === 1) {
      handleNextStep();
      return;
    }

    if (mode === 'login') {
      const errs = validateLogin();
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        return;
      }
      setFieldErrors({});
      setLoading(true);
      try {
        const res = await login({ email: email.trim(), password });
        setStoredToken(res.token);
        onAuthenticated(res.user);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setFormError('Invalid email or password. Please check your credentials and try again.');
        } else {
          setFormError(err instanceof Error ? err.message : 'Unable to log in right now.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Signup step 2 submit
    const s1Errs = validateStep1();
    if (Object.keys(s1Errs).length > 0) {
      changeStep(1);
      setFieldErrors(s1Errs);
      return;
    }
    const s2Errs = validateStep2();
    if (Object.keys(s2Errs).length > 0) {
      setFieldErrors(s2Errs);
      return;
    }

    setFieldErrors({});
    setLoading(true);
    try {
      const res = await signup({
        email: email.trim(),
        password,
        name: name.trim() || 'Foodie',
        city,
        address: address.trim() || undefined,
        diet,
        allergens,
        defaultBudget: Number(defaultBudget) || 500,
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      if (isEmailExistsError(err)) {
        setEmailExistsConflict(true);
        setFormError('An account with this email already exists.');
      } else {
        setFormError(err instanceof Error ? err.message : 'Unable to create your account right now.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-canvas text-ink flex flex-col lg:grid lg:grid-cols-[minmax(420px,46%)_1fr]">
      {/* Desktop Split Brand Panel — sticky full viewport height, high-contrast dark stops only */}
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-[100dvh] flex-col justify-between bg-gradient-to-br from-brand-700 via-brand-800 to-[#7C2D12] text-white p-9 xl:p-12 overflow-hidden">
        <div>
          <BrandMark size="lg" tone="dark" />
          <p className="text-brand-50 text-sm font-medium mt-2.5">
            Safe, smart food ordering across 6 Indian cities
          </p>
        </div>

        <div className="space-y-6 my-6">
          <div className="space-y-2.5">
            <h1 className="text-3xl xl:text-[42px] font-bold tracking-[-0.02em] leading-[1.12] text-white">
              Order anything.
              <br />
              Safely.
            </h1>
            <p className="text-brand-50 text-base max-w-md leading-relaxed">
              Your food concierge checks every dish against your diet, allergens, and budget before
              you ever confirm.
            </p>
          </div>

          <ul className="space-y-3.5 max-w-md" aria-label="Safety guarantees">
            {TRUST_POINTS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="flex items-start gap-3">
                  <span className="h-10 w-10 rounded-[12px] bg-black/15 border border-white/20 inline-flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="h-5 w-5 text-white" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-white leading-snug">{item.title}</p>
                    <p className="text-sm text-brand-50 leading-snug mt-0.5">{item.description}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-100">
            Bengaluru · Mumbai · Delhi · Hyderabad · Pune · Chennai
          </p>
          <div
            data-testid="auth-food-grid"
            className="hidden [@media(min-height:760px)]:grid grid-cols-4 gap-2.5 max-w-md"
            aria-hidden="true"
          >
            {DECORATIVE_TILES.map((tile) => (
              <div
                key={tile.cuisine}
                className="flex flex-col items-center gap-1.5 rounded-card bg-black/15 border border-white/15 p-2.5"
              >
                <FoodTile cuisine={tile.cuisine} size="sm" />
                <span className="text-xs font-semibold text-white leading-tight text-center">
                  {tile.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Mobile Full-Bleed Brand Header — compact (<= ~160px) with safe-area padding */}
      <header
        data-testid="auth-mobile-header"
        className="lg:hidden w-full bg-gradient-to-br from-brand-700 via-brand-800 to-[#7C2D12] text-white px-4 pb-3.5 pt-[max(16px,env(safe-area-inset-top))]"
      >
        <div className="flex items-center justify-between gap-2">
          <BrandMark size="sm" tone="dark" />
          <span className="text-xs font-medium text-brand-50 whitespace-nowrap">6 Indian cities</span>
        </div>
        <h1 className="text-[24px] font-bold tracking-[-0.015em] leading-[1.2] text-white mt-2.5 whitespace-nowrap">
          Order anything. Safely.
        </h1>
        <div className="relative mt-2.5 -mx-4">
          <div
            className="flex items-center gap-2 overflow-x-auto no-scrollbar px-4 pr-6"
            aria-label="Safety guarantees"
          >
            {TRUST_POINTS.map((item) => {
              const Icon = item.icon;
              return (
                <span
                  key={item.title}
                  className="inline-flex items-center gap-1 rounded-pill bg-black/15 border border-white/20 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.mobileTitle}</span>
                </span>
              );
            })}
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-[#7C2D12]/90 to-transparent"
          />
        </div>
      </header>

      {/* Form Panel — consistent top offset clamp(24px, 10vh, 96px) across all tabs/steps */}
      <main className="flex-1 flex items-start justify-center px-4 py-4 sm:px-6 lg:px-10 lg:pt-[clamp(24px,10vh,96px)] lg:pb-6">
        <div
          ref={cardRef}
          data-testid="auth-card"
          className="w-full max-w-[460px] bg-surface rounded-card border border-border shadow-md overflow-hidden scroll-mt-4"
        >
          {/* Tabs */}
          <div className="px-4 pt-4 sm:px-6 sm:pt-5">
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 bg-canvas border border-border p-1 rounded-input gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                disabled={loading}
                onClick={() => switchMode('signup')}
                className={`min-h-[44px] sm:min-h-[40px] rounded-[9px] text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1 ${
                  mode === 'signup'
                    ? 'bg-brand-700 text-white shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Sign up
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                disabled={loading}
                onClick={() => switchMode('login')}
                className={`min-h-[44px] sm:min-h-[40px] rounded-[9px] text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1 ${
                  mode === 'login'
                    ? 'bg-brand-700 text-white shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Log in
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate className="p-4 sm:px-6 sm:py-5 space-y-3">
            {/* Heading + Signup Progress Indicator */}
            {mode === 'signup' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2
                    ref={stepHeadingRef}
                    tabIndex={-1}
                    className="text-xl font-bold tracking-[-0.015em] text-ink outline-none"
                  >
                    {step === 1 ? 'Create your account' : 'Set your safety rules'}
                  </h2>
                  <span className="text-xs font-semibold text-brand-700 whitespace-nowrap">
                    Step {step} of 2
                  </span>
                </div>
                <div
                  className="grid grid-cols-2 gap-1.5"
                  role="progressbar"
                  aria-label="Signup progress"
                  aria-valuemin={1}
                  aria-valuemax={2}
                  aria-valuenow={step}
                >
                  <span className="h-1.5 rounded-pill bg-brand-700" />
                  <span
                    className={`h-1.5 rounded-pill transition-colors duration-200 ${
                      step === 2 ? 'bg-brand-700' : 'bg-border'
                    }`}
                  />
                </div>
                <p className="text-[13px] text-muted leading-snug">
                  {step === 1
                    ? 'Start with your login details.'
                    : 'Diet and allergen guardrails are enforced in code.'}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <h2
                  ref={stepHeadingRef}
                  tabIndex={-1}
                  className="text-xl font-bold tracking-[-0.015em] text-ink outline-none"
                >
                  Welcome back
                </h2>
                <p className="text-[13px] text-muted leading-snug">
                  Log in to view your cart, live orders, and safety shield.
                </p>
              </div>
            )}

            {/* Error Alert Banner */}
            {formError && (
              <div
                ref={errorAlertRef}
                role="alert"
                className="rounded-input bg-red-50 border border-red-200 text-danger-text text-[13px] px-3.5 py-2.5 flex items-start gap-2.5 scroll-mt-4"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-danger" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium leading-snug">{formError}</p>
                  {emailExistsConflict && (
                    <button
                      type="button"
                      onClick={() => switchMode('login', { focusPassword: true })}
                      className="inline-flex items-center gap-1 text-[13px] font-bold text-brand-700 hover:text-brand-800 underline underline-offset-2 min-h-[44px] sm:min-h-[32px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 rounded"
                    >
                      Log in with {email.trim() || 'this email'}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* SIGNUP STEP 1 */}
            {mode === 'signup' && step === 1 && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium text-ink mb-1">
                    Full name
                  </label>
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      clearFieldError('name');
                    }}
                    placeholder="Aarav Sharma"
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={fieldErrors.name ? 'auth-name-err' : undefined}
                    className={inputClass(Boolean(fieldErrors.name))}
                  />
                  {fieldErrors.name && (
                    <p
                      id="auth-name-err"
                      className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                    >
                      {fieldErrors.name}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="auth-email" className="block text-sm font-medium text-ink mb-1">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError('email');
                      setEmailExistsConflict(false);
                    }}
                    placeholder="you@example.com"
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email ? 'auth-email-err' : undefined}
                    className={inputClass(Boolean(fieldErrors.email))}
                  />
                  {fieldErrors.email && (
                    <p
                      id="auth-email-err"
                      className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                    >
                      {fieldErrors.email}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-medium text-ink mb-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      ref={passwordInputRef}
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        clearFieldError('password');
                      }}
                      placeholder="At least 8 characters"
                      aria-invalid={Boolean(fieldErrors.password)}
                      aria-describedby={`auth-pw-hint${fieldErrors.password ? ' auth-pw-err' : ''}`}
                      className={inputClass(Boolean(fieldErrors.password), 'pr-12')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] inline-flex items-center justify-center rounded-input text-muted hover:text-ink hover:bg-canvas transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {fieldErrors.password && (
                    <p
                      id="auth-pw-err"
                      className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                    >
                      {fieldErrors.password}
                    </p>
                  )}

                  {/* Password Strength Meter & Hint */}
                  <div id="auth-pw-hint" className="mt-2 space-y-1">
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      {[1, 2, 3, 4].map((segment) => (
                        <span
                          key={segment}
                          className={`h-1 flex-1 rounded-pill transition-colors duration-200 ${
                            strength.score >= segment ? strength.barClass : 'bg-border'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex items-start justify-between gap-2 text-[13px]">
                      <span className="text-muted leading-snug">{strength.hint}</span>
                      {strength.label && (
                        <span className={`font-semibold whitespace-nowrap ${strength.textClass}`}>
                          {strength.label}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <Button type="button" variant="primary" size="lg" fullWidth onClick={handleNextStep}>
                  <span>Continue</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            )}

            {/* SIGNUP STEP 2 */}
            {mode === 'signup' && step === 2 && (
              <div className="space-y-3">
                {/* Diet Segmented Control */}
                <fieldset>
                  <legend className="block text-sm font-medium text-ink mb-1">Diet</legend>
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
                          disabled={loading}
                          onClick={() => setDiet(opt.value)}
                          className={`min-h-[44px] sm:min-h-[38px] rounded-[9px] text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1 ${
                            active
                              ? 'bg-brand-700 text-white shadow-sm'
                              : 'text-muted hover:text-ink hover:bg-surface/70'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Allergen Chips */}
                <fieldset>
                  <legend className="block text-sm font-medium text-ink mb-0.5">
                    Allergens to block
                  </legend>
                  <p className="text-[13px] text-muted mb-2 leading-snug">
                    Blocked across every menu search and cart add.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a);
                      const label = a.replace('_', ' ');
                      return (
                        <Chip
                          key={a}
                          tone={active ? 'danger' : 'neutral'}
                          active={active}
                          icon={
                            active ? (
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : undefined
                          }
                          onClick={() => toggleAllergen(a)}
                          className="capitalize"
                        >
                          {label}
                        </Chip>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="auth-budget"
                      className="block text-sm font-medium text-ink mb-1"
                    >
                      Default budget (₹)
                    </label>
                    <input
                      id="auth-budget"
                      name="defaultBudget"
                      type="number"
                      inputMode="numeric"
                      min={100}
                      max={10000}
                      step={50}
                      value={defaultBudget}
                      onChange={(e) => {
                        setDefaultBudget(e.target.value);
                        clearFieldError('budget');
                      }}
                      placeholder="500"
                      aria-invalid={Boolean(fieldErrors.budget)}
                      aria-describedby={fieldErrors.budget ? 'auth-budget-err' : undefined}
                      className={`${inputClass(Boolean(fieldErrors.budget))} tabular-nums`}
                    />
                    {fieldErrors.budget && (
                      <p
                        id="auth-budget-err"
                        className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                      >
                        {fieldErrors.budget}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="auth-city"
                      className="block text-sm font-medium text-ink mb-1"
                    >
                      City
                    </label>
                    <select
                      id="auth-city"
                      name="city"
                      autoComplete="address-level2"
                      value={city}
                      onChange={(e) => {
                        setCity(e.target.value);
                        clearFieldError('city');
                      }}
                      aria-invalid={Boolean(fieldErrors.city)}
                      aria-describedby={fieldErrors.city ? 'auth-city-err' : undefined}
                      className={inputClass(Boolean(fieldErrors.city))}
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.city && (
                      <p
                        id="auth-city-err"
                        className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                      >
                        {fieldErrors.city}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="auth-address"
                    className="block text-sm font-medium text-ink mb-1"
                  >
                    Delivery address <span className="text-muted font-normal">(optional)</span>
                  </label>
                  <input
                    id="auth-address"
                    name="address"
                    type="text"
                    autoComplete="street-address"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      clearFieldError('address');
                    }}
                    placeholder={`Indiranagar 100ft Rd, ${city}`}
                    aria-invalid={Boolean(fieldErrors.address)}
                    aria-describedby={fieldErrors.address ? 'auth-address-err' : undefined}
                    className={inputClass(Boolean(fieldErrors.address))}
                  />
                  {fieldErrors.address && (
                    <p
                      id="auth-address-err"
                      className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                    >
                      {fieldErrors.address}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    disabled={loading}
                    onClick={() => {
                      setFormError('');
                      setEmailExistsConflict(false);
                      setFieldErrors({});
                      changeStep(1);
                    }}
                    className="shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Back</span>
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    loading={loading}
                    fullWidth
                    className="whitespace-nowrap"
                  >
                    {loading ? 'Creating...' : 'Create account'}
                  </Button>
                </div>
              </div>
            )}

            {/* LOGIN */}
            {mode === 'login' && (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-sm font-medium text-ink mb-1"
                  >
                    Email
                  </label>
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError('email');
                      setFormError('');
                    }}
                    placeholder="you@example.com"
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email ? 'login-email-err' : undefined}
                    className={inputClass(Boolean(fieldErrors.email))}
                  />
                  {fieldErrors.email && (
                    <p
                      id="login-email-err"
                      className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                    >
                      {fieldErrors.email}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-medium text-ink mb-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      ref={passwordInputRef}
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        clearFieldError('password');
                        setFormError('');
                      }}
                      placeholder="Your password"
                      aria-invalid={Boolean(fieldErrors.password)}
                      aria-describedby={fieldErrors.password ? 'login-pw-err' : undefined}
                      className={inputClass(Boolean(fieldErrors.password), 'pr-12')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] inline-flex items-center justify-center rounded-input text-muted hover:text-ink hover:bg-canvas transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <p
                      id="login-pw-err"
                      className="mt-1 text-[13px] font-medium text-danger-text leading-tight"
                    >
                      {fieldErrors.password}
                    </p>
                  )}
                </div>

                <Button type="submit" variant="primary" size="lg" loading={loading} fullWidth>
                  {loading ? 'Logging in...' : 'Log in'}
                </Button>
              </div>
            )}

            {/* Footer safety note */}
            <div className="pt-2.5 border-t border-border flex items-center justify-center gap-1.5 text-[13px] text-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-700 shrink-0" aria-hidden="true" />
              <span>Your diet &amp; allergen rules are enforced on the server.</span>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
