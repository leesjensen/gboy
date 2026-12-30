// Shopping cart for signed-in users: "Add to cart" on a recipe page (with a
// servings scale and the option to leave out what you already have), the
// header cart link with a count, and the cart page (#/cart), where items are
// checked off while shopping. State and syncing live in src/cart.js.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { addRecipeToCart, cartGroups, removeFromCart, toggleCartItem, useShoppingCart } from './cart.js'
import { isInfoBlock, recipeColumns, scaleIngredient, scaleLabel, scales } from './cooking.js'
import { CheckCircle, ConfirmButton } from './Cook.jsx'
import { rememberSignInReturn } from './supabase.js'
import { Breadcrumbs, Icon } from './ui.jsx'

// A recipe's ingredient lines at a scale: [{ text, section, scaled }], where
// section is the label the line sits under ("For the sauce") and scaled says
// whether its amount changed.
export function cartLines(recipe, scale) {
  const { ingredientColumn } = recipeColumns(recipe.blocks.filter((block) => !isInfoBlock(block)))
  let section = null
  const lines = []
  for (const block of ingredientColumn) {
    if (block.type === 'label') section = block.text.replace(/:\s*$/, '')
    else if (block.type === 'ingredient' && block.text.trim()) {
      const { text, scaled } = scaleIngredient(block.text, scale)
      lines.push({ text, section, scaled: scaled && scale !== 1 })
    }
  }
  return lines
}

const pillButton = 'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold ring-1 transition'

// In the Ingredients header. Signed out, it leads to sign-in and back.
export function AddToCartButton({ recipe, userId }) {
  const cart = useShoppingCart()
  const [open, setOpen] = useState(false)
  const hasIngredients = useMemo(() => cartLines(recipe, 1).length > 0, [recipe])
  if (!hasIngredients) return null

  if (!userId) {
    return (
      <a href="#/account" onClick={() => rememberSignInReturn()} title="Sign in to keep a shopping cart" className={`${pillButton} bg-white text-forest ring-forest/12 hover:ring-forest/30`}>
        <Icon name="cart" className="size-4" /> Add to cart
      </a>
    )
  }
  const inCart = cart.items.filter((item) => item.recipeId === recipe.id)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${pillButton} ${inCart.length ? 'bg-gold-pale text-forest ring-gold/50 hover:ring-gold' : 'bg-white text-forest ring-forest/12 hover:ring-forest/30'}`}>
        <Icon name="cart" className="size-4" />
        {inCart.length ? 'In your cart' : 'Add to cart'}
      </button>
      {open && <AddToCartDialog recipe={recipe} inCart={inCart} onClose={() => setOpen(false)} />}
    </>
  )
}

function AddToCartDialog({ recipe, inCart, onClose }) {
  const [scale, setScale] = useState(inCart[0]?.scale || 1)
  const lines = useMemo(() => cartLines(recipe, scale), [recipe, scale])
  // Lines (by index) to leave out, such as things already in the pantry.
  const [skipped, setSkipped] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState(null)
  const dialog = useRef(null)
  const chosen = lines.filter((_, index) => !skipped.includes(index))

  useEffect(() => {
    const onKey = (event) => event.key === 'Escape' && !saving && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, saving])
  useEffect(() => {
    dialog.current?.querySelector('[data-autofocus]')?.focus()
  }, [added])

  async function add() {
    setSaving(true)
    setError('')
    try {
      const saved = await addRecipeToCart(recipe, scale, chosen.map(({ text, section }) => ({ text, section })))
      setAdded(saved.length)
    } catch (err) {
      setError(navigator.onLine === false ? 'You’re offline. Adding to the cart needs a connection.' : err.message || 'That didn’t save. Try again in a moment.')
    } finally {
      setSaving(false)
    }
  }

  let lastSection = null
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-forest/40 p-4 backdrop-blur-sm" onPointerDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="cart-dialog-title" className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col rounded-[1.65rem] bg-cream shadow-2xl">
        {added != null ? (
          <div className="p-6 text-center">
            <span className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-forest text-white"><Icon name="check" className="size-6" /></span>
            <h2 id="cart-dialog-title" className="font-serif text-2xl font-semibold text-forest">In your cart</h2>
            <p className="mt-2 text-sm text-forest/60">
              {added} {added === 1 ? 'item' : 'items'} from {recipe.title}{scale !== 1 ? ` (${scaleLabel(scale)})` : ''}.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <a href="#/cart" data-autofocus className="inline-flex items-center gap-2 rounded-full bg-forest px-5 py-3 text-sm font-semibold text-white transition hover:bg-forest-light">
                <Icon name="cart" className="size-4" /> View cart
              </a>
              <button type="button" onClick={onClose} className="rounded-full px-5 py-3 text-sm font-semibold text-forest/70 ring-1 ring-forest/12 transition hover:bg-white hover:text-forest">
                Keep browsing
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="border-b border-forest/8 p-5 pb-4 sm:p-6 sm:pb-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[0.66rem] font-bold uppercase tracking-[0.18em] text-coral">Shopping cart</p>
                  <h2 id="cart-dialog-title" className="mt-1 font-serif text-2xl font-semibold leading-tight text-forest">{recipe.title}</h2>
                </div>
                <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-forest/60 transition hover:bg-white hover:text-forest">
                  <Icon name="close" className="size-5" />
                </button>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <span className="text-sm font-semibold text-forest/70" id="cart-servings">Servings</span>
                <div role="radiogroup" aria-labelledby="cart-servings" className="flex flex-wrap gap-1.5">
                  {scales.map((option) => (
                    <button key={option.value} type="button" role="radio" aria-checked={scale === option.value} onClick={() => setScale(option.value)} className={`min-w-11 rounded-full px-3 py-1.5 text-sm font-semibold transition ${scale === option.value ? 'bg-forest text-white' : 'bg-white text-forest/70 ring-1 ring-forest/12 hover:text-forest'}`}>
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3 sm:px-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-xs leading-5 text-forest/50">{chosen.length ? 'Uncheck anything you already have.' : 'Check what you need to buy.'}</p>
                <button type="button" onClick={() => setSkipped(chosen.length ? lines.map((_, index) => index) : [])} className="shrink-0 rounded-full px-3 py-1 text-xs font-semibold text-forest/70 ring-1 ring-forest/12 transition hover:bg-white hover:text-forest">
                  {chosen.length ? 'Clear all' : 'Select all'}
                </button>
              </div>
              <ul className="space-y-0.5">
                {lines.map((line, index) => {
                  const heading = line.section && line.section !== lastSection ? line.section : null
                  lastSection = line.section
                  const included = !skipped.includes(index)
                  return (
                    <li key={index}>
                      {heading && <p className="pb-1 pt-3 font-serif text-base font-semibold text-forest">{heading}</p>}
                      <button type="button" aria-pressed={included} onClick={() => setSkipped((current) => (included ? [...current, index] : current.filter((item) => item !== index)))} className="flex w-full gap-3 rounded-xl px-2 py-1.5 text-left text-sm leading-6 transition hover:bg-white/70">
                        <CheckCircle checked={included} />
                        <span className={included ? 'text-forest/85' : 'text-forest/40 line-through'}>
                          {line.scaled ? <strong className="font-semibold text-coral">{line.text}</strong> : line.text}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              {scale !== 1 && <p className="mt-3 text-xs leading-5 text-forest/50">Amounts at the start of each line are scaled {scaleLabel(scale)}. Check amounts mentioned inside a line.</p>}
            </div>
            <div className="border-t border-forest/8 p-5 pt-4 sm:p-6 sm:pt-4">
              {inCart.length > 0 && <p className="mb-3 text-xs leading-5 text-forest/55">This replaces the {inCart.length} {inCart.length === 1 ? 'item' : 'items'} from this recipe already in your cart.</p>}
              {error && <p role="alert" className="mb-3 text-sm text-coral">{error}</p>}
              <button type="button" data-autofocus onClick={add} disabled={saving || !chosen.length} className="flex w-full items-center justify-center gap-2 rounded-full bg-forest px-5 py-3 text-sm font-semibold text-white transition hover:bg-forest-light disabled:cursor-not-allowed disabled:opacity-50">
                <Icon name="cart" className="size-4" />
                {saving ? 'Adding…' : `${inCart.length ? 'Update cart' : 'Add to cart'} · ${chosen.length} ${chosen.length === 1 ? 'item' : 'items'}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

// Header link, signed in only, with the number of items still to buy.
export function CartHeaderLink() {
  const cart = useShoppingCart()
  if (cart.status === 'signed-out') return null
  const toBuy = cart.items.filter((item) => !item.checked).length
  return (
    <a href="#/cart" aria-label={toBuy ? `Shopping cart, ${toBuy} to buy` : 'Shopping cart'} title="Shopping cart" className="relative grid size-9 place-items-center rounded-full text-forest/70 transition hover:bg-white hover:text-forest">
      <Icon name="cart" className="size-5" />
      {toBuy > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-coral px-1 text-[0.62rem] font-bold leading-none text-white">{toBuy > 99 ? '99+' : toBuy}</span>}
    </a>
  )
}

export function CartPage() {
  const cart = useShoppingCart()
  const groups = cartGroups(cart.items)
  const checkedIds = cart.items.filter((item) => item.checked).map((item) => item.id)
  const toBuy = cart.items.length - checkedIds.length

  return (
    <main className="mx-auto min-h-[70vh] max-w-3xl px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
      <Breadcrumbs>
        <span className="text-forest">Shopping cart</span>
      </Breadcrumbs>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-4xl font-semibold tracking-tight text-forest sm:text-5xl">Shopping cart</h1>
          {cart.items.length > 0 && (
            <p className="mt-2 text-sm text-forest/60">
              {toBuy ? `${toBuy} to buy` : 'All checked off'}
              {checkedIds.length > 0 && toBuy > 0 && <> · {checkedIds.length} checked off</>}
              {' '}· {groups.length} {groups.length === 1 ? 'recipe' : 'recipes'}
            </p>
          )}
        </div>
        {cart.items.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {checkedIds.length > 0 && toBuy > 0 && (
              <ConfirmButton onConfirm={() => removeFromCart(checkedIds)} confirmLabel="Tap again to remove" className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition">
                <Icon name="check" className="size-4" /> Remove checked
              </ConfirmButton>
            )}
            <ConfirmButton onConfirm={() => removeFromCart()} confirmLabel="Tap again to clear" className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition">
              <Icon name="trash" className="size-4" /> Clear cart
            </ConfirmButton>
          </div>
        )}
      </div>

      {cart.error && <p role="alert" className="mt-5 rounded-2xl bg-coral-pale px-4 py-3 text-sm text-forest">{cart.error}</p>}

      {cart.status === 'loading' && <p className="mt-10 text-sm text-forest/60">Opening your cart…</p>}
      {cart.status === 'error' && !cart.items.length && <p className="mt-10 text-sm text-forest/60">Your cart didn’t load. Check your connection and try again.</p>}
      {cart.status === 'ready' && !cart.items.length && (
        <div className="mt-10 rounded-[1.65rem] bg-white p-8 text-center shadow-sm ring-1 ring-forest/8">
          <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-sage-pale text-forest"><Icon name="cart" className="size-6" /></span>
          <h2 className="font-serif text-2xl font-semibold text-forest">Your cart is empty.</h2>
          <p className="mt-2 text-sm text-forest/60">Open a recipe and tap <strong className="font-semibold">Add to cart</strong> to put its ingredients here.</p>
          <a href="#/category/all" className="mt-6 inline-flex items-center gap-2 rounded-full bg-forest px-5 py-3 text-sm font-semibold text-white transition hover:bg-forest-light">
            Browse recipes <Icon name="arrow" className="size-4" />
          </a>
        </div>
      )}

      <div className="mt-8 space-y-5">
        {groups.map((group) => (
          <CartGroup key={group.key} group={group} />
        ))}
      </div>
    </main>
  )
}

function CartGroup({ group }) {
  const left = group.items.filter((item) => !item.checked).length
  let lastSection = null
  return (
    <section className="rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-6">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-serif text-xl font-semibold leading-snug text-forest">
            {group.recipeId ? <a href={`#/recipe/${group.recipeId}`} className="transition hover:text-coral">{group.recipeTitle}</a> : group.recipeTitle}
          </h2>
          <p className="mt-0.5 text-xs font-semibold text-forest/45">
            {group.scale !== 1 && <span className="mr-2 rounded-full bg-gold-pale px-2 py-0.5 text-forest/70">{scaleLabel(group.scale)} servings</span>}
            {left ? `${left} of ${group.items.length} to buy` : 'All checked off'}
          </p>
        </div>
        <ConfirmButton onConfirm={() => removeFromCart(group.items.map((item) => item.id))} confirmLabel="Remove?" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition" idleClassName="text-forest/50 ring-1 ring-forest/10 hover:bg-cream hover:text-forest">
          <span className="flex items-center gap-1"><Icon name="close" className="size-3.5" /> Remove</span>
        </ConfirmButton>
      </div>
      <ul className="space-y-0.5">
        {group.items.map((item) => {
          const heading = item.section && item.section !== lastSection ? item.section : null
          lastSection = item.section
          return (
            <li key={item.id}>
              {heading && <p className="pb-1 pt-3 text-[0.68rem] font-bold uppercase tracking-[0.14em] text-forest/45">{heading}</p>}
              <button type="button" aria-pressed={item.checked} onClick={() => toggleCartItem(item.id)} className="flex w-full gap-3 rounded-xl px-2 py-2 text-left text-base leading-6 transition hover:bg-cream/70">
                <CheckCircle checked={item.checked} />
                <span className={item.checked ? 'text-forest/40 line-through' : 'text-forest/85'}>{item.text}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
