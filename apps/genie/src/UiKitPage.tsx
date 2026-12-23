import { Bell, Flame, Mic, ShieldCheck, ShoppingBag, Sparkles } from 'lucide-react';
import { useState } from 'react';
import {
  Avatar,
  Badge,
  BrandMark,
  Button,
  Card,
  Chip,
  Dialog,
  FoodTile,
  IconButton,
  Markdown,
  Sheet,
  Skeleton,
  Stepper,
  Toast,
  VegMark,
} from './ui';

const SAMPLE_MARKDOWN = `### Order Preview
I blocked **Peanut Chikki (\`D1154\`)** because it contains **peanut** on your safety shield.

- **Restaurant:** Chaat Hub 1 (\`R001\`)
- **Dish:** 2× Mysore Masala Dosa — ₹544
- **Total:** **₹571** *(Delivery FREE, GST ₹27)*

| Item | Qty | Price |
| --- | :---: | ---: |
| Mysore Masala Dosa | 2 | ₹544 |
| GST (5%) | — | ₹27 |

<script>window.__xss=true</script>
Safe raw HTML stripped above.`;

export function UiKitPage() {
  const [qty, setQty] = useState(2);
  const [allergenActive, setAllergenActive] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-20 bg-surface/95 backdrop-blur border-b border-border px-6 py-3 flex items-center justify-between">
        <BrandMark size="md" />
        <Badge tone="brand" dot>
          UI Kit · Phase 0 Foundations
        </Badge>
      </header>

      <main className="max-w-5xl mx-auto p-6 space-y-8">
        <section className="space-y-3">
          <h1 className="text-3xl font-bold tracking-[-0.02em]">Twiggy Genie Design Primitives</h1>
          <p className="text-base text-muted max-w-2xl">
            Bundled Plus Jakarta Sans + JetBrains Mono (trace only), warm cream canvas (`#FBF7F2`),
            ink text (`#1F1A17`), WCAG AA contrast, soft shadows, and 44px mobile tap targets.
          </p>
        </section>

        {/* Color Swatches */}
        <Card padding="lg" className="space-y-4">
          <h2 className="text-lg font-bold">Color Tokens</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 text-xs">
            {[
              ['brand-50', 'bg-brand-50 border border-border', '#FFF7ED'],
              ['brand-100', 'bg-brand-100', '#FFEDD5'],
              ['brand-500', 'bg-brand-500', '#F97316'],
              ['brand-600', 'bg-brand-600', '#EA580C'],
              ['brand-700', 'bg-brand-700', '#C2410C'],
              ['brand-800', 'bg-brand-800', '#9A3412'],
              ['canvas', 'bg-canvas border border-border', '#FBF7F2'],
              ['surface', 'bg-surface border border-border', '#FFFFFF'],
              ['ink', 'bg-ink', '#1F1A17'],
              ['muted', 'bg-muted', '#6B625B'],
              ['placeholder', 'bg-placeholder', '#766C64'],
              ['success', 'bg-success', '#0E9F6E'],
              ['success-fill', 'bg-success-fill', '#047857'],
              ['veg', 'bg-veg', '#16A34A'],
              ['danger', 'bg-danger', '#DC2626'],
              ['danger-text', 'bg-danger-text', '#B91C1C'],
            ].map(([name, cls, hex]) => (
              <div key={name} className="space-y-1.5">
                <div className={`h-11 rounded-input ${cls}`} />
                <p className="font-semibold text-ink">{name}</p>
                <p className="font-mono text-[11px] text-muted">{hex}</p>
              </div>
            ))}
          </div>
        </Card>

        {/* BrandMark */}
        <Card padding="lg" className="space-y-4">
          <h2 className="text-lg font-bold">BrandMark</h2>
          <div className="flex flex-wrap items-center gap-6">
            <BrandMark size="sm" />
            <BrandMark size="md" />
            <BrandMark size="lg" />
            <BrandMark size="md" iconOnly />
            <div className="bg-brand-700 px-4 py-3 rounded-card">
              <BrandMark size="lg" tone="dark" />
            </div>
          </div>
        </Card>

        {/* Buttons & IconButtons */}
        <Card padding="lg" className="space-y-4">
          <h2 className="text-lg font-bold">Button & IconButton</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary">Place order · ₹760</Button>
            <Button variant="success">Yes, place order</Button>
            <Button variant="secondary">Not yet</Button>
            <Button variant="ghost">Cancel</Button>
            <Button variant="danger">Clear cart</Button>
            <Button variant="primary" loading>
              Placing...
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
            <IconButton aria-label="Voice input" variant="secondary">
              <Mic className="h-4 w-4" />
            </IconButton>
            <IconButton aria-label="Open cart" variant="primary">
              <ShoppingBag className="h-4 w-4" />
            </IconButton>
            <IconButton aria-label="Notifications" variant="ghost">
              <Bell className="h-4 w-4" />
            </IconButton>
            <IconButton aria-label="Remove item" variant="danger">
              <Flame className="h-4 w-4" />
            </IconButton>
          </div>
        </Card>

        {/* Chips, Badges & Avatars */}
        <Card padding="lg" className="space-y-4">
          <h2 className="text-lg font-bold">Chip, Badge & Avatar</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="shield" icon={<ShieldCheck className="h-3.5 w-3.5 text-veg" />}>
              Veg
            </Chip>
            <Chip
              tone="danger"
              active={allergenActive}
              onClick={() => setAllergenActive((a) => !a)}
            >
              No peanut
            </Chip>
            <Chip tone="brand" icon={<Sparkles className="h-3.5 w-3.5" />}>
              ₹500 budget
            </Chip>
            <Chip tone="warning">Over budget</Chip>
            <Chip tone="success">Safe for you</Chip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="info" dot>
              PLACED
            </Badge>
            <Badge tone="indigo" dot>
              ACCEPTED
            </Badge>
            <Badge tone="warning" dot pulse>
              PREPARING
            </Badge>
            <Badge tone="brand" dot pulse>
              OUT FOR DELIVERY
            </Badge>
            <Badge tone="success" dot>
              DELIVERED
            </Badge>
            <Badge tone="neutral">CANCELLED</Badge>
          </div>
          <div className="flex items-center gap-3">
            <Avatar name="Aarav Sharma" size="sm" tone="brand" />
            <Avatar name="Priya Iyer" size="md" tone="ink" />
            <Avatar name="Kabir" size="lg" tone="soft" />
          </div>
        </Card>

        {/* VegMark, FoodTile & Stepper */}
        <Card padding="lg" className="space-y-4">
          <h2 className="text-lg font-bold">VegMark, FoodTile & Stepper</h2>
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-3">
              <VegMark type="veg" />
              <span className="text-sm">Veg</span>
              <VegMark type="egg" />
              <span className="text-sm">Egg</span>
              <VegMark type="nonveg" />
              <span className="text-sm">Non-veg</span>
            </div>
            <Stepper value={qty} onChange={setQty} itemName="Mysore Masala Dosa" />
            <span className="text-sm font-bold tabular-nums">₹{qty * 272}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {[
              'South Indian',
              'North Indian',
              'Biryani',
              'Chinese',
              'Street Food',
              'Desserts',
              'Italian',
              'Healthy',
              'Seafood',
            ].map((c) => (
              <div key={c} className="flex flex-col items-center gap-1">
                <FoodTile cuisine={c} size="md" />
                <span className="text-[11px] text-muted">{c}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* Dialog, Sheet, Toast & Skeleton */}
        <Card padding="lg" className="space-y-4">
          <h2 className="text-lg font-bold">Overlays, Toast & Skeleton</h2>
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => setDialogOpen(true)}>
              Open Dialog (focus trap + Esc)
            </Button>
            <Button variant="secondary" onClick={() => setSheetOpen(true)}>
              Open Sheet (bottom on mobile)
            </Button>
          </div>
          <div className="grid sm:grid-cols-2 gap-3 pt-1">
            <Toast item={{ id: '1', tone: 'success', title: 'Order placed!', description: 'ORD-7770477B · ETA 34 min' }} />
            <Toast item={{ id: '2', tone: 'danger', title: 'Blocked for your safety', description: 'Peanut Chikki contains peanut.' }} />
          </div>
          <div className="grid sm:grid-cols-3 gap-3 pt-1">
            <div className="flex items-center gap-3">
              <Skeleton variant="circle" />
              <div className="flex-1 space-y-2">
                <Skeleton variant="line" className="w-3/4" />
                <Skeleton variant="line" className="w-1/2" />
              </div>
            </div>
            <Skeleton variant="card" className="h-16" />
            <Skeleton variant="card" className="h-16" />
          </div>
        </Card>

        {/* Sanitized Markdown */}
        <Card padding="lg" className="space-y-3">
          <h2 className="text-lg font-bold">Markdown (react-markdown + remark-gfm, no rehype-raw)</h2>
          <Markdown content={SAMPLE_MARKDOWN} />
        </Card>

        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title="Clear your cart?"
          description="This removes all items from Chaat Hub 1."
        >
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Keep items
            </Button>
            <Button variant="danger" onClick={() => setDialogOpen(false)}>
              Clear cart
            </Button>
          </div>
        </Dialog>

        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Your cart" side="bottom">
          <div className="p-4 space-y-3">
            <p className="text-sm text-muted">
              On mobile this opens as a bottom sheet with drag handle, scrim, and safe-area padding.
            </p>
            <Button fullWidth onClick={() => setSheetOpen(false)}>
              Done
            </Button>
          </div>
        </Sheet>
      </main>
    </div>
  );
}
