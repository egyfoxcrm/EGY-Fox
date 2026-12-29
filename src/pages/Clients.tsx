import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { localName } from '../lib/names'
import { supabase } from '../lib/supabase'
import { PLATFORMS, type Client, type Platform, type Profile } from '../lib/types'
import { useCategories } from '../lib/useCategories'
import { PAGE, appendPage, ilikePattern, upsertSorted, useDebounced, useLoadMoreSentinel } from '../lib/paging'
import { useAuth } from '../auth/AuthProvider'
import { useI18n } from '../i18n/I18nProvider'
import { Button, Card, PageTitle, Spinner } from '../components/ui'
import { PlatformTag, platformStyle } from '../components/PlatformTag'
import ClientProfile, { CategoryChip } from '../components/ClientProfile'
import { useEscape } from '../lib/useEscape'

type ConvLink = { conversation: { id: string }[] | { id: string } | null }
// The table loads only the columns it shows; the opened profile loads the full client.
type Row = Pick<Client, 'id' | 'name' | 'external_id' | 'platform' | 'category_id' | 'phone' | 'city' | 'rep_id' | 'created_at' | 'duplicate_status'>
const ROW_COLS = 'id, name, external_id, platform, category_id, phone, city, rep_id, created_at, duplicate_status'

const select = 'rounded-lg border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-gold'

// All clients (owner) or my clients (rep), filterable by category / platform / duplicates.
export default function Clients() {
  const { isOwner } = useAuth()
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const categories = useCategories()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [dupCount, setDupCount] = useState(0)
  const [opened, setOpened] = useState<(Client & ConvLink) | null>(null)
  const [people, setPeople] = useState<Profile[]>([])
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState('all')
  const [platform, setPlatform] = useState<'all' | Platform>('all')
  const [dupOnly, setDupOnly] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  useEscape(() => setOpenId(null), openId !== null)
  const search = useDebounced(query.trim())

  // Filters run on the server; the same builder serves pages and single-row realtime refreshes.
  const listQuery = useCallback(() => {
    let q = supabase.from('clients').select(ROW_COLS)
    if (cat === 'none') q = q.is('category_id', null)
    else if (cat !== 'all') q = q.eq('category_id', cat)
    if (platform !== 'all') q = q.eq('platform', platform)
    if (dupOnly) q = q.eq('duplicate_status', 'pending')
    const pat = ilikePattern(search)
    if (pat) q = q.or(`name.ilike.${pat},phone.ilike.${pat},city.ilike.${pat}`)
    return q
  }, [cat, platform, dupOnly, search])

  const reqId = useRef(0)
  const load = useCallback(async () => {
    const id = ++reqId.current
    setRows(null)
    const { data } = await listQuery().order('created_at', { ascending: false }).limit(PAGE)
    if (id !== reqId.current) return
    const list = (data as Row[]) ?? []
    setRows(list)
    setHasMore(list.length === PAGE)
  }, [listQuery])

  const loadMore = async () => {
    if (!rows?.length || loadingMore || !hasMore) return
    const id = reqId.current
    setLoadingMore(true)
    const { data } = await listQuery()
      .lte('created_at', rows[rows.length - 1].created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE)
    setLoadingMore(false)
    if (id !== reqId.current) return
    const list = (data as Row[]) ?? []
    setRows((r) => (r ? appendPage(r, list) : r))
    setHasMore(list.length === PAGE)
  }
  const sentinel = useLoadMoreSentinel(() => void loadMore(), hasMore && !loadingMore)

  // The red duplicates number: a count, no rows downloaded.
  const loadDupCount = useCallback(async () => {
    const { count } = await supabase.from('clients').select('id', { count: 'exact', head: true }).eq('duplicate_status', 'pending')
    setDupCount(count ?? 0)
  }, [])

  const loadOpened = useCallback(async (id: string) => {
    const { data } = await supabase.from('clients').select('*, conversation:conversations(id)').eq('id', id).maybeSingle()
    setOpened((cur) => (openIdRef.current === id ? (data as (Client & ConvLink) | null) : cur))
  }, [])
  const openIdRef = useRef(openId)
  const listQueryRef = useRef(listQuery)
  const hasMoreRef = useRef(hasMore)
  useEffect(() => {
    openIdRef.current = openId
    listQueryRef.current = listQuery
    hasMoreRef.current = hasMore
  })

  useEffect(() => {
    if (openId) void loadOpened(openId)
    else setOpened(null)
  }, [openId, loadOpened])

  useEffect(() => {
    void load()
  }, [load])

  // Realtime: re-read only the client that changed.
  const refreshRow = useCallback(async (id: string) => {
    const { data } = await listQueryRef.current().eq('id', id).maybeSingle()
    const row = data as Row | null
    setRows((list) => {
      if (!list) return list
      const rest = list.filter((c) => c.id !== id)
      if (!row) return rest
      const last = rest[rest.length - 1]
      const known = list.some((c) => c.id === id)
      if (!known && hasMoreRef.current && last && row.created_at < last.created_at) return rest
      return upsertSorted(rest, row, 'created_at')
    })
  }, [])

  useEffect(() => {
    void loadDupCount()
    let timer: number | undefined
    const ch = supabase
      .channel('clients-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, (p) => {
        const id = ((p.new as { id?: string })?.id ?? (p.old as { id?: string })?.id) as string | undefined
        if (!id) return
        if (p.eventType === 'DELETE') setRows((list) => list && list.filter((c) => c.id !== id))
        else void refreshRow(id)
        if (openIdRef.current === id) void loadOpened(id)
        window.clearTimeout(timer)
        timer = window.setTimeout(() => void loadDupCount(), 500)
      })
      .subscribe()
    return () => {
      window.clearTimeout(timer)
      void supabase.removeChannel(ch)
    }
  }, [refreshRow, loadOpened, loadDupCount])

  const onSaved = () => {
    if (!openId) return
    void loadOpened(openId)
    void refreshRow(openId)
    void loadDupCount()
  }

  useEffect(() => {
    if (!isOwner) return
    supabase
      .from('profiles')
      .select('*')
      .then(({ data }) => setPeople((data as Profile[]) ?? []))
  }, [isOwner])

  const visible = rows ?? []
  const convId = (c: ConvLink) => (Array.isArray(c.conversation) ? c.conversation[0]?.id : c.conversation?.id)
  const date = (iso: string) => new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' })
  const repName = (id: string | null) => {
    const p = people.find((x) => x.id === id)
    return p ? p.full_name || p.email : '—'
  }

  return (
    <>
      <PageTitle>{t('clients')}</PageTitle>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} className={`${select} w-56`} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} className={select}>
          <option value="all">{t('allCategories')}</option>
          <option value="none">{t('noCategory')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{localName(c, lang)}</option>
          ))}
        </select>
        <select value={platform} onChange={(e) => setPlatform(e.target.value as 'all' | Platform)} className={select}>
          <option value="all">{t('allPlatforms')}</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>{platformStyle[p].label}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={dupOnly} onChange={(e) => setDupOnly(e.target.checked)} className="accent-gold" />
          {t('duplicatesOnly')}
          {dupCount > 0 && <span className="rounded-full bg-danger px-2 text-xs font-bold text-white">{dupCount}</span>}
        </label>
      </div>

      <div className="flex gap-4">
        <Card className="min-w-0 flex-1 overflow-x-auto p-0">
          {rows === null ? (
            <div className="flex justify-center p-8">
              <Spinner />
            </div>
          ) : visible.length === 0 ? (
            <p className="p-8 text-center text-sm text-ink-soft">{t('noClients')}</p>
          ) : (
            <table className="block w-full text-sm md:table md:whitespace-nowrap">
              <thead className="hidden bg-cream text-ink-soft md:table-header-group">
                <tr className="text-start">
                  <th className="px-4 py-2 text-start font-medium">{t('clientName')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('platform')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('category')}</th>
                  <th className="hidden px-4 py-2 text-start font-medium md:table-cell">{t('phone')}</th>
                  <th className="hidden px-4 py-2 text-start font-medium lg:table-cell">{t('city')}</th>
                  {isOwner && <th className="hidden px-4 py-2 text-start font-medium lg:table-cell">{t('rep')}</th>}
                  <th className="px-4 py-2 text-start font-medium">{t('createdAt')}</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line md:table-row-group">
                {visible.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setOpenId(c.id)}
                    className={`flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 transition hover:bg-cream md:table-row md:p-0 ${c.id === openId ? 'bg-gold-light' : ''}`}
                  >
                    <td className="w-full font-semibold md:w-auto md:px-4 md:py-2.5">
                      {c.name || c.external_id}
                      {c.duplicate_status === 'pending' && <span className="ms-2 text-danger" title={t('possibleDuplicate')}>⚠</span>}
                    </td>
                    <td className="md:px-4 md:py-2.5"><PlatformTag platform={c.platform} /></td>
                    <td className="md:px-4 md:py-2.5"><CategoryChip category={categories.find((x) => x.id === c.category_id)} /></td>
                    <td className="md:table-cell md:px-4 md:py-2.5" dir="ltr">{c.phone}</td>
                    <td className="hidden md:px-4 md:py-2.5 lg:table-cell">{c.city}</td>
                    {isOwner && <td className="text-ink-soft md:hidden md:px-4 md:py-2.5 lg:table-cell">{repName(c.rep_id)}</td>}
                    <td className="text-ink-soft md:px-4 md:py-2.5">{date(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {rows !== null && hasMore && (
            <div ref={sentinel} className="border-t border-line p-3 text-center">
              <Button variant="ghost" className="w-full md:w-auto" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? t('loadingMore') : t('loadMore')}
              </Button>
            </div>
          )}
        </Card>

        {openId && opened && (
          <aside className="fixed inset-0 z-40 overflow-y-auto bg-surface p-4 md:static md:w-80 md:shrink-0 md:rounded-2xl md:border md:border-line md:shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">{t('clientProfile')}</h2>
              <button onClick={() => setOpenId(null)} className="text-ink-soft hover:text-ink" aria-label={t('cancel')}>✕</button>
            </div>
            {convId(opened) && (
              <Button variant="ghost" className="mb-3 w-full" onClick={() => navigate(`/inbox?chat=${convId(opened)}`)}>
                {t('openChat')}
              </Button>
            )}
            <ClientProfile client={opened} categories={categories} onSaved={onSaved} />
          </aside>
        )}
      </div>
    </>
  )
}
