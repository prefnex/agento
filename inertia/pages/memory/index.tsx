import { useRef, useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { CalendarClock, Heart, Info, Pencil, Search, Trash2 } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { Avatar } from '~/components/ui/avatar'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type MemoryItem = Data.Memory.Memory

type PageProps = InertiaProps<{
  memories: MemoryItem[]
  pendingMemories: MemoryItem[]
  autoMemory: boolean
  selectedType: string | null
  search: string | null
  derivedByMemoryId: Record<string, MemoryItem[]>
}>

const TYPE_TABS = ['all', 'preference', 'fact', 'commitment', 'person'] as const

const TYPE_ICONS: Record<string, typeof Heart> = {
  preference: Heart,
  fact: Info,
  commitment: CalendarClock,
}

/**
 * Memory dashboard (K043, screens §3.8): the auto-save switch on top,
 * type tabs, search above the list, and one row per memory with its
 * source and date. "People" rows carry an avatar with the first letter;
 * edit replaces the content in place and forget deletes with a confirm
 * (the richer FGT-05 dialog is K046).
 */
export default function MemoryIndex({
  memories,
  pendingMemories = [],
  autoMemory,
  selectedType,
  search,
  derivedByMemoryId = {},
}: PageProps) {
  const { t, locale } = useTranslation()
  const [searchText, setSearchText] = useState(search ?? '')
  const [editing, setEditing] = useState<MemoryItem | null>(null)
  const [forgetting, setForgetting] = useState<MemoryItem | null>(null)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const visit = (type: string | null, q: string) => {
    const data: Record<string, string> = {}
    if (type && type !== 'all') {
      data.type = type
    }
    if (q.trim()) {
      data.q = q.trim()
    }
    router.get('/memory', data, {
      only: ['memories', 'pendingMemories', 'selectedType', 'search'],
      preserveState: true,
      preserveScroll: true,
    })
  }

  const onSearchChange = (value: string) => {
    setSearchText(value)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => visit(selectedType, value), 300)
  }

  const activeTab = selectedType ?? 'all'

  return (
    <>
      <Head title={t('memory.title')} />
      <div className="flex flex-col gap-2">
        <PageHeader title={t('memory.title')} />
        <p className="text-sm text-muted-foreground">{t('memory.description')}</p>
      </div>

      <GroupedList>
        <GroupedListRow>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{t('memory.autoSave.label')}</span>
            <span className="text-sm text-muted-foreground">
              {t('memory.autoSave.description')}
            </span>
          </span>
          <Switch
            checked={autoMemory}
            aria-label={t('memory.autoSave.label')}
            onCheckedChange={(checked) => {
              router.patch('/memory/auto-memory', { autoMemory: checked }, { preserveScroll: true })
            }}
          />
        </GroupedListRow>
        <GroupedListRow>
          <Form
            route="privacy.forgetTopic"
            method="post"
            className="flex min-w-0 flex-1 items-center gap-2"
          >
            {({ processing }) => (
              <>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <label htmlFor="forget-topic" className="font-medium">
                    {t('privacy.topic.label')}
                  </label>
                  <Input
                    id="forget-topic"
                    name="topicText"
                    required
                    maxLength={500}
                    placeholder={t('privacy.topic.placeholder')}
                    aria-label={t('privacy.topic.label')}
                  />
                </span>
                <Button type="submit" size="sm" variant="secondary" disabled={processing}>
                  {t('privacy.topic.action')}
                </Button>
              </>
            )}
          </Form>
        </GroupedListRow>
        <GroupedListRow>
          <span className="min-w-0 flex-1 font-medium">{t('memory.import.entry')}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => router.get('/memory/import')}
          >
            {t('memory.import.entryAction')}
          </Button>
        </GroupedListRow>
      </GroupedList>

      {pendingMemories.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h2 className="font-medium">{t('memory.pending.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('memory.pending.description')}</p>
          <GroupedList>
            {pendingMemories.map((memory) => (
              <GroupedListRow key={memory.id}>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span dir="auto" className="font-medium whitespace-pre-wrap">
                    {memory.content}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(`memory.sources.${memory.source}`)}
                    {' · '}
                    {t(`memory.types.${memory.type}`)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Form
                    route="memory.confirmPending"
                    routeParams={{ id: memory.id }}
                    method="patch"
                    options={{ preserveScroll: true }}
                  >
                    {({ processing }) => (
                      <Button type="submit" size="sm" disabled={processing}>
                        {t('memory.pending.confirm')}
                      </Button>
                    )}
                  </Form>
                  <Form
                    route="memory.dismissPending"
                    routeParams={{ id: memory.id }}
                    method="delete"
                    options={{ preserveScroll: true }}
                  >
                    {({ processing }) => (
                      <Button type="submit" size="sm" variant="ghost" disabled={processing}>
                        {t('memory.pending.dismiss')}
                      </Button>
                    )}
                  </Form>
                </span>
              </GroupedListRow>
            ))}
          </GroupedList>
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={searchText}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={t('memory.search.placeholder')}
            aria-label={t('memory.search.label')}
            className="ps-9"
          />
        </div>

        <div role="tablist" aria-label={t('memory.title')} className="flex flex-wrap gap-1.5">
          {TYPE_TABS.map((tab) => (
            <Button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              variant={activeTab === tab ? 'secondary' : 'ghost'}
              size="sm"
              className={cn('rounded-pill', activeTab === tab && 'shadow-elevation-1')}
              onClick={() => visit(tab === 'all' ? null : tab, searchText)}
            >
              {t(`memory.types.${tab}`)}
            </Button>
          ))}
        </div>
      </div>

      {memories.length === 0 ? (
        <Card>
          <p className="text-sm text-muted-foreground">{t('memory.empty')}</p>
        </Card>
      ) : (
        <GroupedList>
          {memories.map((memory) => {
            const Icon = TYPE_ICONS[memory.type]
            return (
              <GroupedListRow key={memory.id}>
                {memory.type === 'person' ? (
                  <Avatar size="sm" className="shrink-0" aria-hidden="true">
                    {memory.content.trim().charAt(0) || '?'}
                  </Avatar>
                ) : Icon ? (
                  <span
                    aria-hidden="true"
                    className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                  >
                    <Icon className="size-4" />
                  </span>
                ) : null}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span dir="auto" className="font-medium whitespace-pre-wrap">
                    {memory.content}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(`memory.sources.${memory.source}`)}
                    {' · '}
                    <time dateTime={memory.createdAt}>
                      {formatDate(memory.createdAt, locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </time>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('memory.edit.action')}
                    title={t('memory.edit.action')}
                    onClick={() => setEditing(memory)}
                  >
                    <Pencil aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('memory.delete.action')}
                    title={t('memory.delete.action')}
                    onClick={() => setForgetting(memory)}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </span>
              </GroupedListRow>
            )
          })}
        </GroupedList>
      )}

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null)
          }
        }}
      >
        <DialogContent>
          {editing ? (
            <Form
              key={editing.id}
              route="memory.update"
              routeParams={{ id: editing.id }}
              method="patch"
              options={{ preserveScroll: true }}
              onSuccess={() => setEditing(null)}
            >
              {({ processing }) => (
                <>
                  <DialogHeader>
                    <DialogTitle>{t('memory.edit.title')}</DialogTitle>
                    <DialogDescription>{t('memory.edit.contentLabel')}</DialogDescription>
                  </DialogHeader>
                  <Textarea
                    name="content"
                    defaultValue={editing.content}
                    rows={4}
                    required
                    aria-label={t('memory.edit.contentLabel')}
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={processing}
                      onClick={() => setEditing(null)}
                    >
                      {t('memory.edit.cancel')}
                    </Button>
                    <Button type="submit" disabled={processing}>
                      {t('memory.edit.save')}
                    </Button>
                  </div>
                </>
              )}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={forgetting !== null}
        onOpenChange={(open) => {
          if (!open) {
            setForgetting(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('memory.delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>{t('memory.delete.description')}</AlertDialogDescription>
          </AlertDialogHeader>
          {forgetting ? (
            <p dir="auto" className="text-sm font-medium whitespace-pre-wrap">
              {forgetting.content}
            </p>
          ) : null}
          {forgetting && derivedByMemoryId[forgetting.id]?.length ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">{t('memory.forget.derivedTitle')}</p>
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {derivedByMemoryId[forgetting.id].map((memory) => (
                  <li key={memory.id} dir="auto" className="break-words whitespace-pre-wrap">
                    {memory.content}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {forgetting ? (
            <Form
              route="privacy.forgetItem"
              routeParams={{ id: forgetting.id }}
              method="post"
              options={{ preserveScroll: true }}
              onSuccess={() => setForgetting(null)}
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('memory.delete.cancel')}
                  </AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('memory.delete.confirm')}
                  </Button>
                </AlertDialogFooter>
              )}
            </Form>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

MemoryIndex.layout = [AppLayout]
