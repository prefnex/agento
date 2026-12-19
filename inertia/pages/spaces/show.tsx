import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form, Link, useRouter } from '@adonisjs/inertia/react'
import {
  ArrowLeft,
  Bell,
  FileText,
  ListChecks,
  MessagesSquare,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import Segmented from '~/components/common/segmented'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/components/ui/alert_dialog'
import { Badge } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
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

type SpaceItem = Data.Spaces.Space
type Descriptor = NonNullable<SpaceItem['items']>[number]

type PageProps = InertiaProps<{
  space: SpaceItem
  pageMessages: Record<string, string>
}>

type PickerType = 'conversation' | 'vault_file' | 'task' | 'reminder'
type Tab = 'overview' | PickerType

const PICKER_TYPES: PickerType[] = ['conversation', 'vault_file', 'task', 'reminder']

const TYPE_ICONS: Record<string, typeof MessagesSquare> = {
  conversation: MessagesSquare,
  vault_file: FileText,
  task: ListChecks,
  reminder: Bell,
}

const TAB_LABEL_KEYS: Record<Tab, string> = {
  overview: 'spaces.tabs.overview',
  conversation: 'spaces.tabs.chats',
  vault_file: 'spaces.tabs.files',
  task: 'spaces.tabs.tasks',
  reminder: 'spaces.tabs.reminders',
}

const ADD_TITLE_KEYS: Record<PickerType, string> = {
  conversation: 'spaces.add.titleChats',
  vault_file: 'spaces.add.titleFiles',
  task: 'spaces.add.titleTasks',
  reminder: 'spaces.add.titleReminders',
}

const EMPTY_ITEM_KEYS: Record<PickerType, string> = {
  conversation: 'spaces.items.emptyChats',
  vault_file: 'spaces.items.emptyFiles',
  task: 'spaces.items.emptyTasks',
  reminder: 'spaces.items.emptyReminders',
}

/**
 * Space detail (K071, screens §3.16): shell + sub-sidebar with
 * overview / chats / files / tasks / reminders. Overview shows
 * the description, the latest grouped items and the add action;
 * each tab lists its grouped items (by reference, SPC-02) with
 * remove actions, and the add picker offers only the owner's
 * existing items. Goals/monitors stay chat-only in v1.
 */
export default function SpacesShow({ space }: PageProps) {
  const { t, locale } = useTranslation()
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('overview')
  const [pickerType, setPickerType] = useState<PickerType | null>(null)
  const [deleting, setDeleting] = useState(false)

  const items = space.items ?? []
  const candidates = space.candidates ?? []
  const byType = (type: PickerType) => items.filter((item) => item.itemType === type)
  const latest = [...items].slice(-5).reverse()
  const tabs: Tab[] = ['overview', ...PICKER_TYPES]

  const itemDate = (item: Descriptor) =>
    (item.updatedAt ?? item.createdAt)
      ? formatDate(item.updatedAt ?? item.createdAt ?? '', locale, { dateStyle: 'medium' })
      : null

  const itemRow = (item: Descriptor, removable: boolean) => {
    const Icon = TYPE_ICONS[item.itemType] ?? FileText
    const date = itemDate(item)
    return (
      <GroupedListRow key={`${item.itemType}:${item.itemId}`}>
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span dir="auto" className="truncate font-medium">
            {item.title ?? t(`spaces.types.${item.itemType}`)}
          </span>
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="neutral">{t(`spaces.types.${item.itemType}`)}</Badge>
            {date ? (
              <time dateTime={item.updatedAt ?? item.createdAt ?? undefined}>{date}</time>
            ) : null}
            {!item.available ? (
              <Badge variant="destructive">{t('spaces.items.unavailable')}</Badge>
            ) : null}
          </span>
        </span>
        {item.itemType === 'conversation' && item.available ? (
          <Link
            route="chats.show"
            routeParams={{ id: item.itemId }}
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          >
            {t('spaces.items.openChat')}
          </Link>
        ) : null}
        {removable ? (
          <Form
            route="spaces.items.remove"
            routeParams={{ id: space.id }}
            method="post"
            options={{ preserveScroll: true }}
          >
            <input type="hidden" name="itemType" value={item.itemType} />
            <input type="hidden" name="itemId" value={item.itemId} />
            <Button type="submit" variant="ghost" size="sm" className="text-destructive">
              <X aria-hidden="true" className="size-4" />
              {t('spaces.items.remove')}
            </Button>
          </Form>
        ) : null}
      </GroupedListRow>
    )
  }

  return (
    <>
      <Head title={space.name} />
      <div className="flex flex-col gap-2">
        <Link
          route="spaces.index"
          className="inline-flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
          {t('spaces.detail.allSpaces')}
        </Link>
        <PageHeader
          title={space.name}
          actions={
            <>
              <Form route="spaces.chats.store" routeParams={{ id: space.id }} method="post">
                {({ processing }) => (
                  <Button type="submit" variant="secondary" size="sm" disabled={processing}>
                    <MessagesSquare aria-hidden="true" className="size-4" />
                    {t('spaces.detail.newChat')}
                  </Button>
                )}
              </Form>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive"
                onClick={() => setDeleting(true)}
              >
                <Trash2 aria-hidden="true" className="size-4" />
                {t('spaces.detail.deleteSpace')}
              </Button>
            </>
          }
        />
      </div>

      <div className="flex flex-col gap-6 md:flex-row">
        <nav
          aria-label={space.name}
          className="flex shrink-0 gap-1 overflow-x-auto md:w-56 md:flex-col md:overflow-visible"
        >
          {tabs.map((candidate) => {
            const active = tab === candidate
            const count = candidate === 'overview' ? null : byType(candidate).length
            return (
              <button
                key={candidate}
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => setTab(candidate)}
                className={cn(
                  'flex h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-start text-sm whitespace-nowrap transition-colors',
                  active
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                )}
              >
                {t(TAB_LABEL_KEYS[candidate])}
                {count !== null ? (
                  <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
                ) : null}
              </button>
            )
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {tab === 'overview' ? (
            <>
              <Card>
                {space.description ? (
                  <p dir="auto" className="text-sm whitespace-pre-wrap">
                    {space.description}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t('spaces.detail.noDescription')}
                  </p>
                )}
              </Card>

              {items.length > 0 ? (
                <GroupedList title={t('spaces.detail.latest')}>
                  {latest.map((item) => itemRow(item, false))}
                </GroupedList>
              ) : (
                <Card>
                  <p className="text-sm text-muted-foreground">{t('spaces.items.emptyAll')}</p>
                </Card>
              )}

              <div>
                <Button type="button" onClick={() => setPickerType('conversation')}>
                  <Plus aria-hidden="true" className="size-4" />
                  {t('spaces.detail.add')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setPickerType(tab)}
                >
                  <Plus aria-hidden="true" className="size-4" />
                  {t('spaces.detail.add')}
                </Button>
              </div>
              {byType(tab).length > 0 ? (
                <GroupedList>{byType(tab).map((item) => itemRow(item, true))}</GroupedList>
              ) : (
                <Card>
                  <p className="text-sm text-muted-foreground">{t(EMPTY_ITEM_KEYS[tab])}</p>
                </Card>
              )}
            </>
          )}
        </div>
      </div>

      <Dialog
        open={pickerType !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPickerType(null)
          }
        }}
      >
        <DialogContent>
          {pickerType ? (
            <>
              <DialogHeader>
                <DialogTitle>{t(ADD_TITLE_KEYS[pickerType])}</DialogTitle>
                <DialogDescription>{t('spaces.description')}</DialogDescription>
              </DialogHeader>
              <Segmented
                value={pickerType}
                onChange={(value) => setPickerType(value as PickerType)}
                options={PICKER_TYPES.map((type) => ({
                  value: type,
                  label: t(`spaces.types.${type}`),
                }))}
                ariaLabel={t(ADD_TITLE_KEYS[pickerType])}
              />
              {candidates.filter((candidate) => candidate.itemType === pickerType).length > 0 ? (
                <GroupedList>
                  {candidates
                    .filter((candidate) => candidate.itemType === pickerType)
                    .map((candidate) => {
                      const date = itemDate(candidate)
                      return (
                        <GroupedListRow key={`${candidate.itemType}:${candidate.itemId}`}>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span dir="auto" className="truncate font-medium">
                              {candidate.title ?? t(`spaces.types.${candidate.itemType}`)}
                            </span>
                            {date ? (
                              <time
                                dateTime={candidate.updatedAt ?? candidate.createdAt ?? undefined}
                                className="text-xs text-muted-foreground"
                              >
                                {date}
                              </time>
                            ) : null}
                          </span>
                          <Form
                            route="spaces.items.store"
                            routeParams={{ id: space.id }}
                            method="post"
                            options={{ preserveScroll: true }}
                            onSuccess={() => setPickerType(null)}
                          >
                            <input type="hidden" name="itemType" value={candidate.itemType} />
                            <input type="hidden" name="itemId" value={candidate.itemId} />
                            <Button type="submit" size="sm">
                              <Plus aria-hidden="true" className="size-4" />
                              {t('spaces.add.action')}
                            </Button>
                          </Form>
                        </GroupedListRow>
                      )
                    })}
                </GroupedList>
              ) : (
                <p className="text-sm text-muted-foreground">{t('spaces.add.empty')}</p>
              )}
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleting}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(false)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('spaces.delete.title')}</AlertDialogTitle>
            <AlertDialogDescription>{t('spaces.delete.description')}</AlertDialogDescription>
          </AlertDialogHeader>
          <Form
            route="spaces.destroy"
            routeParams={{ id: space.id }}
            method="delete"
            options={{ preserveScroll: true }}
            onSuccess={() => {
              setDeleting(false)
              router.visit({ route: 'spaces.index' })
            }}
          >
            {({ processing }) => (
              <AlertDialogFooter>
                <AlertDialogCancel disabled={processing}>
                  {t('spaces.delete.cancel')}
                </AlertDialogCancel>
                <Button type="submit" variant="destructive" disabled={processing}>
                  {t('spaces.delete.confirm')}
                </Button>
              </AlertDialogFooter>
            )}
          </Form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

SpacesShow.layout = [AppLayout]
