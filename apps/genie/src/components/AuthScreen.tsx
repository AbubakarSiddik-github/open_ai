import { Utensils } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { login, setStoredToken, signup } from '../api';
import { ALLERGEN_OPTIONS, CITIES, type DietType, type UserProfile } from '../types';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState<string>('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState(500);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await login({ email, password })
          : await signup({
              email,
              password,
              name: name || 'Foodie',
              city,
              address: address.trim() || undefined,
              diet,
              allergens,
              defaultBudget: Number(defaultBudget) || 500,
            });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-stone-50 to-amber-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-stone-200 overflow-hidden">
        <div className="bg-orange-600 px-6 py-5 text-white flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-white/20 flex items-center justify-center">
            <Utensils className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Twiggy Genie</h1>
            <p className="text-orange-100 text-xs">Safe AI food ordering across 6 Indian cities</p>
          </div>
        </div>

        <div className="p-6">
          <div className="grid grid-cols-2 bg-stone-100 p-1 rounded-xl mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`py-2 text-sm font-medium rounded-lg transition ${
                mode === 'signup' ? 'bg-white shadow text-stone-900' : 'text-stone-500'
              }`}
            >
              Sign up
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-2 text-sm font-medium rounded-lg transition ${
                mode === 'login' ? 'bg-white shadow text-stone-900' : 'text-stone-500'
              }`}
            >
              Log in
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">Full name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 mb-1">Password</label>
              <input
                required
                minLength={mode === 'signup' ? 8 : 1}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Min 8 characters' : 'Your password'}
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">
                      Default budget (₹)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={defaultBudget}
                      onChange={(e) => setDefaultBudget(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Delivery address (optional)
                  </label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Indiranagar 100ft Rd, Bengaluru"
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Diet</label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['veg', 'jain', 'eggetarian', 'nonveg'] as const).map((d) => (
                      <button
                        type="button"
                        key={d}
                        onClick={() => setDiet(d)}
                        className={`py-1.5 rounded-lg text-xs font-medium border transition capitalize ${
                          diet === d
                            ? 'bg-orange-600 text-white border-orange-600'
                            : 'bg-white text-stone-600 border-stone-200 hover:border-orange-300'
                        }`}
                      >
                        {d === 'eggetarian' ? 'Egg' : d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Allergens to block (enforced in code)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                          allergens.includes(a)
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-stone-50 text-stone-600 border-stone-200 hover:border-red-300'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2">
                {error}
              </div>
            )}

            <button
              disabled={loading}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold transition disabled:opacity-60"
            >
              {loading ? 'Please wait...' : mode === 'signup' ? 'Create account & start ordering' : 'Log in'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
