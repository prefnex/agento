import { useEffect, useRef, useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import {
  Download,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Music,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Vault as VaultIcon,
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
import { Button, buttonVariants } from '~/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatBytes } from '~/lib/format'
import { cn } from '~/lib/utils'
import { urlFor } from '~/client'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type VaultFile = Data.Vault.VaultFile
type VaultFolder = Data.Vault.VaultFolder

type StorageLocationData = {
  id: string
  kind: string
  label: string | null
  isDefault: boolean
  status: string
  fileCount: number
  createdAt: string
}

type OauthSecretData = {
  id: string
  kind: string
  label: string
  allowedHost: string
}

type TransferData = {
  id: string
  fromLocationId: string | null
  toLocationId: string | null
  fileId: string | null
  status: string
  filesTotal: number
  filesDone: number
  error: string | null
  createdAt: string
}

type PageProps = InertiaProps<{
  files: VaultFile[]
  folders: VaultFolder[]
  locations: StorageLocationData[]
  oauthSecrets: OauthSecretData[]
  activeTransfer: TransferData | null
  latestTransfer: TransferData | null
  usedBytes: number
  quotaBytes: number | null
  currentBackendName: string | null
  selectedFolderId: string | null
  selectedType: string | null
  search: string | null
  view: 'files' | 'trash'
  downloadAll: { token: string; status: 'pending' | 'ready' | 'expired' } | null
  deepFileSearch: boolean
}>

const TYPE_TABS = ['all', 'document', 'image', 'video', 'audio', 'other', 'generated'] as const

function kindIcon(file: VaultFile) {
  switch (file.mediaKind) {
    case 'image':
      return ImageIcon
    case 'video':
      return Film
    case 'audio':
      return Music
    default:
      return FileText
  }
}

/**
 * One oauth-secret picker (K050-R10): the shared Select both
 * location-dialog pickers use, following the sheet's move-picker
 * pattern (items + SelectValue placeholder).
 */
function SecretPicker(props: {
  label: string
  options: OauthSecretData[]
  value: string
  onChange: (value: string) => void
}) {
  const items = [
    { value: '__none__', label: props.label },
    ...props.options.map((secret) => ({
      value: secret.id,
      label: `${secret.label} (${secret.allowedHost})`,
    })),
  ]
  return (
    <label className="flex flex-col gap-1 text-sm">
      {props.label}
      <Select
        value={props.value === '' ? '__none__' : props.value}
        onValueChange={(value) => {
          if (value && value !== '__none__') {
            props.onChange(value)
          }
        }}
        items={items}
      >
        <SelectTrigger className="w-full">
          <SelectValue placeholder={props.label} />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  )
}

/**
 * The vault dashboard (K049, screens §3.9): sub-sidebar with search,
 * folder tree, "from the assistant" and the usage meter; grid/list
 * segmented; drag-drop + button upload with progress; multi-select
 * with a bulk bar; and a file sheet with image preview, download,
 * move, trash/restore. Download-all polls its single-use token
 * until the queued zip is ready.
 */
export default function VaultIndex(props: PageProps) {
  const { files, folders, locations, oauthSecrets, usedBytes, quotaBytes, currentBackendName } =
    props
  const { t, locale } = useTranslation()
  const [searchText, setSearchText] = useState(props.search ?? '')
  const [layout, setLayout] = useState<'grid' | 'list'>('list')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openFile, setOpenFile] = useState<VaultFile | null>(null)
  const [renameText, setRenameText] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [deletingFolder, setDeletingFolder] = useState<VaultFolder | null>(null)
  const [addingLocation, setAddingLocation] = useState(false)
  const [disconnectingLocation, setDisconnectingLocation] = useState<StorageLocationData | null>(
    null
  )
  const [accessSecretId, setAccessSecretId] = useState('')
  const [refreshSecretId, setRefreshSecretId] = useState('')
  const [uploadState, setUploadState] = useState<{ active: boolean; percent: number }>({
    active: false,
    percent: 0,
  })
  const [dragOver, setDragOver] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const trashed = props.view === 'trash'
  const activeType = props.selectedType ?? 'all'
  const usagePercent =
    quotaBytes && quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0

  const visit = (overrides: {
    folderId?: string | null
    type?: string | null
    q?: string
    view?: string
  }) => {
    const data: Record<string, string> = {}
    const folderId = overrides.folderId !== undefined ? overrides.folderId : props.selectedFolderId
    const type = overrides.type !== undefined ? overrides.type : props.selectedType
    const q = overrides.q !== undefined ? overrides.q : (props.search ?? '')
    const view = overrides.view !== undefined ? overrides.view : props.view
    if (folderId) {
      data.folderId = folderId
    }
    if (type && type !== 'all') {
      data.type = type
    }
    if (q.trim()) {
      data.q = q.trim()
    }
    if (view === 'trash') {
      data.view = 'trash'
    }
    router.get('/vault', data, {
      only: ['files', 'selectedFolderId', 'selectedType', 'search', 'view'],
      preserveState: true,
      preserveScroll: true,
    })
  }

  const onSearchChange = (value: string) => {
    setSearchText(value)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => visit({ q: value }), 300)
  }

  // Poll the download-all token until the zip lands (VLT-24).
  const downloadAll = props.downloadAll
  useEffect(() => {
    if (!downloadAll || downloadAll.status !== 'pending') {
      return
    }
    const timer = setTimeout(() => {
      router.get(
        '/vault',
        { downloadAll: downloadAll.token },
        { only: ['downloadAll'], preserveState: true, preserveScroll: true }
      )
    }, 3000)
    return () => clearTimeout(timer)
  }, [downloadAll])

  // Poll while a transfer runs so progress and flipped files land live.
  const activeTransfer = props.activeTransfer
  useEffect(() => {
    if (!activeTransfer) {
      return
    }
    const timer = setTimeout(() => {
      router.get(
        '/vault',
        {},
        {
          only: ['files', 'locations', 'activeTransfer', 'latestTransfer'],
          preserveState: true,
          preserveScroll: true,
        }
      )
    }, 3000)
    return () => clearTimeout(timer)
  }, [activeTransfer])

  const locationName = (location: StorageLocationData) =>
    location.kind === 'managed'
      ? t('vault.locations.managed')
      : `${t('vault.locations.drive')}${location.label ? ` — ${location.label}` : ''}`

  const uploadFiles = async (picked: FileList | File[]) => {
    const list = Array.from(picked)
    if (list.length === 0) {
      return
    }
    setUploadState({ active: true, percent: 0 })
    for (const file of list) {
      const formData = new FormData()
      formData.append('file', file)
      if (props.selectedFolderId && props.selectedFolderId !== 'root') {
        formData.append('folderId', props.selectedFolderId)
      }
      await router.post('/vault/files', formData, {
        forceFormData: true,
        preserveScroll: true,
        onProgress: (event) => {
          if (event && event.total && event.total > 0) {
            setUploadState({
              active: true,
              percent: Math.round((event.loaded / event.total) * 100),
            })
          }
        },
      })
    }
    setUploadState({ active: false, percent: 0 })
  }

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const trashSelected = () => {
    for (const id of selected) {
      router.delete(urlFor('vault.files.trash', { id }), { preserveScroll: true })
    }
    setSelected(new Set())
  }

  const openSheet = (file: VaultFile) => {
    setOpenFile(file)
    setRenameText(file.name)
  }

  const childrenByParent = new Map<string | null, VaultFolder[]>()
  for (const folder of folders) {
    const siblings = childrenByParent.get(folder.parentId) ?? []
    siblings.push(folder)
    childrenByParent.set(folder.parentId, siblings)
  }

  const renderFolderTree = (parentId: string | null, depth: number): React.ReactNode => (
    <>
      {(childrenByParent.get(parentId) ?? []).map((folder) => (
        <span key={folder.id} className="flex flex-col">
          <span
            className="group/folder flex items-center gap-1"
            style={{ paddingInlineStart: `${depth * 12}px` }}
          >
            <button
              type="button"
              onClick={() => visit({ folderId: folder.id, view: 'files' })}
              aria-current={props.selectedFolderId === folder.id ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-9 flex-1 items-center gap-2 rounded-lg px-2 text-start text-sm',
                props.selectedFolderId === folder.id
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'hover:bg-accent'
              )}
            >
              <Folder aria-hidden="true" className="size-4 shrink-0" />
              <span dir="auto" className="truncate">
                {folder.name}
              </span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('vault.folders.delete')}
              title={t('vault.folders.delete')}
              onClick={() => setDeletingFolder(folder)}
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </Button>
          </span>
          {renderFolderTree(folder.id, depth + 1)}
        </span>
      ))}
    </>
  )

  return (
    <>
      <Head title={t('vault.title')} />
      <div className="flex flex-col gap-2">
        <PageHeader title={t('vault.title')} />
        <p className="text-sm text-muted-foreground">{t('vault.description')}</p>
      </div>

      <div className="flex flex-col gap-6 md:flex-row">
        <aside className="flex w-full shrink-0 flex-col gap-4 md:w-60">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={searchText}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t('vault.search.placeholder')}
              aria-label={t('vault.search.label')}
              className="ps-9"
            />
          </div>

          <GroupedList title={t('vault.deepSearch.title')}>
            <GroupedListRow>
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{t('vault.deepSearch.label')}</span>
                <span className="text-sm text-muted-foreground">
                  {t('vault.deepSearch.description')}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t('vault.deepSearch.warning')}
                </span>
              </div>
              <Switch
                checked={props.deepFileSearch}
                onCheckedChange={(checked) =>
                  router.patch(
                    urlFor('vault.deepSearch.update'),
                    { enabled: checked },
                    { preserveScroll: true }
                  )
                }
                aria-label={t('vault.deepSearch.label')}
              />
            </GroupedListRow>
          </GroupedList>

          <nav aria-label={t('vault.folders.title')} className="flex flex-col gap-1">
            <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t('vault.folders.title')}
            </p>
            <button
              type="button"
              onClick={() => visit({ folderId: null, view: 'files' })}
              aria-current={
                !props.selectedFolderId && activeType === 'all' && !trashed ? 'page' : undefined
              }
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-start text-sm',
                !props.selectedFolderId && activeType === 'all' && !trashed
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'hover:bg-accent'
              )}
            >
              <VaultIcon aria-hidden="true" className="size-4 shrink-0" />
              {t('vault.folders.all')}
            </button>
            <button
              type="button"
              onClick={() => visit({ folderId: 'root', view: 'files' })}
              aria-current={props.selectedFolderId === 'root' ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-start text-sm',
                props.selectedFolderId === 'root'
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'hover:bg-accent'
              )}
            >
              <Folder aria-hidden="true" className="size-4 shrink-0" />
              {t('vault.folders.root')}
            </button>
            {renderFolderTree(null, 0)}
            <button
              type="button"
              onClick={() => visit({ type: 'generated', view: 'files' })}
              aria-current={activeType === 'generated' ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-start text-sm',
                activeType === 'generated'
                  ? 'bg-brand-soft text-brand shadow-elevation-1'
                  : 'hover:bg-accent'
              )}
            >
              <Sparkles aria-hidden="true" className="size-4 shrink-0" />
              {t('vault.folders.fromAssistant')}
            </button>
            <button
              type="button"
              onClick={() => visit({ view: trashed ? 'files' : 'trash' })}
              aria-current={trashed ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-start text-sm',
                trashed ? 'bg-brand-soft text-brand shadow-elevation-1' : 'hover:bg-accent'
              )}
            >
              <Trash2 aria-hidden="true" className="size-4 shrink-0" />
              {t('vault.trash.title')}
            </button>
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              onClick={() => setCreatingFolder(true)}
            >
              <FolderPlus aria-hidden="true" />
              {t('vault.folders.create')}
            </Button>
          </nav>

          <Card className="flex flex-col gap-2 p-4">
            <span className="text-sm font-medium">{t('vault.usage.title')}</span>
            <span className="text-sm text-muted-foreground">
              {quotaBytes
                ? t('vault.usage.usedOf', {
                    used: formatBytes(usedBytes, locale),
                    quota: formatBytes(quotaBytes, locale),
                  })
                : formatBytes(usedBytes, locale)}
            </span>
            {quotaBytes ? (
              <div
                role="progressbar"
                aria-valuenow={usagePercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full bg-brand" style={{ width: `${usagePercent}%` }} />
              </div>
            ) : null}
            {currentBackendName ? (
              <span className="text-xs text-muted-foreground">
                {t('vault.usage.currentLocation')}:{' '}
                <span dir="auto" className="font-medium">
                  {currentBackendName}
                </span>
              </span>
            ) : null}
          </Card>

          <Card className="flex flex-col gap-2 p-4">
            <span className="text-sm font-medium">{t('vault.locations.title')}</span>
            {locations.map((location) => (
              <span key={location.id} className="flex flex-col gap-1 text-sm">
                <span className="flex items-center gap-2">
                  <span dir="auto" className="truncate font-medium">
                    {locationName(location)}
                  </span>
                  {location.isDefault ? (
                    <span className="rounded-pill bg-brand-soft px-2 py-0.5 text-xs text-brand">
                      {t('vault.locations.default')}
                    </span>
                  ) : null}
                  {location.status === 'disconnected' ? (
                    <span className="rounded-pill bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {t('vault.locations.disconnected')}
                    </span>
                  ) : null}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t('vault.locations.filesHere', { count: location.fileCount })}
                </span>
                <span className="flex flex-wrap gap-1">
                  {!location.isDefault && location.status === 'available' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        router.post(
                          `/vault/locations/${location.id}/default`,
                          {},
                          { preserveScroll: true }
                        )
                      }
                    >
                      {t('vault.locations.makeDefault')}
                    </Button>
                  ) : null}
                  {location.kind !== 'managed' && location.status === 'available' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setDisconnectingLocation(location)}
                    >
                      {t('vault.locations.disconnect')}
                    </Button>
                  ) : null}
                </span>
              </span>
            ))}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAddingLocation(true)}
            >
              {t('vault.locations.add')}
            </Button>
          </Card>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              value={layout}
              onChange={(value) => setLayout(value as 'grid' | 'list')}
              ariaLabel={t('vault.title')}
              options={[
                { value: 'grid', label: t('vault.view.grid') },
                { value: 'list', label: t('vault.view.list') },
              ]}
            />
            <span className="ms-auto flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => fileInput.current?.click()}
                disabled={uploadState.active}
              >
                <Upload aria-hidden="true" />
                {uploadState.active ? t('vault.upload.uploading') : t('vault.upload.button')}
              </Button>
              <span className="w-full text-xs text-muted-foreground md:w-auto">
                {t('vault.upload.limitNote')}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={() => router.post('/vault/download-all', {}, { preserveScroll: true })}
              >
                <Download aria-hidden="true" />
                {t('vault.selected.downloadAll')}
              </Button>
            </span>
          </div>

          <div role="tablist" aria-label={t('vault.title')} className="flex flex-wrap gap-1.5">
            {TYPE_TABS.map((tab) => (
              <Button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeType === tab}
                variant={activeType === tab ? 'secondary' : 'ghost'}
                size="sm"
                className={cn('rounded-pill', activeType === tab && 'shadow-elevation-1')}
                onClick={() => visit({ type: tab === 'all' ? null : tab })}
              >
                {t(`vault.types.${tab}`)}
              </Button>
            ))}
          </div>

          {props.activeTransfer ? (
            <Card className="flex flex-col gap-2 p-4 text-sm">
              <span>
                {t('vault.locations.transferProgress', {
                  done: props.activeTransfer.filesDone,
                  total: props.activeTransfer.filesTotal,
                })}
              </span>
              <span className="h-2 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full bg-brand"
                  style={{
                    width: `${
                      props.activeTransfer.filesTotal > 0
                        ? Math.round(
                            (props.activeTransfer.filesDone / props.activeTransfer.filesTotal) * 100
                          )
                        : 0
                    }%`,
                  }}
                />
              </span>
            </Card>
          ) : null}
          {!props.activeTransfer && props.latestTransfer?.status === 'failed' ? (
            <Card className="flex items-center gap-3 p-4 text-sm">
              <span>
                {t('vault.locations.transferProgress', {
                  done: props.latestTransfer.filesDone,
                  total: props.latestTransfer.filesTotal,
                })}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  router.post(
                    `/vault/transfers/${props.latestTransfer?.id}/resume`,
                    {},
                    {
                      preserveScroll: true,
                    }
                  )
                }
              >
                {t('vault.locations.resumeTransfer')}
              </Button>
            </Card>
          ) : null}

          {downloadAll && downloadAll.status === 'pending' ? (
            <Card className="p-4 text-sm text-muted-foreground">
              {t('vault.selected.preparing')}
            </Card>
          ) : null}
          {downloadAll && downloadAll.status === 'ready' ? (
            <Card className="flex items-center gap-3 p-4">
              <span className="text-sm">{t('vault.selected.ready')}</span>
              <a
                href={urlFor('vault.downloadAll.consume', { token: downloadAll.token })}
                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
              >
                <Download aria-hidden="true" className="size-4" />
                {t('vault.selected.downloadZip')}
              </a>
            </Card>
          ) : null}

          {selected.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-pill bg-card px-4 py-2 shadow-elevation-2">
              <span className="text-sm font-medium">
                {t('vault.selected.count', { count: selected.size })}
              </span>
              <span className="ms-auto flex items-center gap-1">
                {!trashed ? (
                  <Button type="button" variant="ghost" size="sm" onClick={trashSelected}>
                    <Trash2 aria-hidden="true" />
                    {t('vault.selected.trash')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('vault.file.close')}
                  onClick={() => setSelected(new Set())}
                >
                  <X aria-hidden="true" className="size-4" />
                </Button>
              </span>
            </div>
          ) : null}

          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragOver(false)
              uploadFiles(event.dataTransfer.files)
            }}
            className={cn(
              'flex flex-col gap-3 rounded-2xl',
              dragOver && 'outline-2 outline-dashed outline-brand outline-offset-4'
            )}
          >
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              aria-label={t('vault.upload.button')}
              onChange={(event) => {
                if (event.target.files) {
                  uploadFiles(event.target.files)
                }
                event.target.value = ''
              }}
            />
            {uploadState.active ? (
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <span>{t('vault.upload.uploading')}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full bg-brand"
                    style={{ width: `${uploadState.percent}%` }}
                  />
                </span>
                <span>{uploadState.percent}%</span>
              </div>
            ) : null}

            {trashed ? (
              <p className="text-sm text-muted-foreground">{t('vault.trash.note')}</p>
            ) : null}

            {files.length === 0 ? (
              <Card>
                <p className="text-sm text-muted-foreground">
                  {trashed ? t('vault.trash.empty') : t('vault.empty')}
                </p>
              </Card>
            ) : layout === 'grid' ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {files.map((file) => {
                  const Icon = kindIcon(file)
                  return (
                    <Card key={file.id} className="flex flex-col gap-2 p-3">
                      <span className="flex items-center gap-2">
                        <Checkbox
                          checked={selected.has(file.id)}
                          onCheckedChange={() => toggleSelected(file.id)}
                          aria-label={file.name}
                        />
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 text-start"
                          onClick={() => openSheet(file)}
                        >
                          <Icon
                            aria-hidden="true"
                            className="size-5 shrink-0 text-muted-foreground"
                          />
                          <span dir="auto" className="truncate text-sm font-medium">
                            {file.name}
                          </span>
                        </button>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatBytes(file.sizeBytes, locale)}
                      </span>
                      {file.understandingStatus === 'failed' ? (
                        <span className="text-xs text-destructive">
                          {t('vault.file.understandingFailed')}
                        </span>
                      ) : file.understandingStatus === 'pending' ? (
                        <span className="text-xs text-muted-foreground">
                          {t('vault.file.understandingPending')}
                        </span>
                      ) : null}
                    </Card>
                  )
                })}
              </div>
            ) : (
              <GroupedList>
                {files.map((file) => {
                  const Icon = kindIcon(file)
                  return (
                    <GroupedListRow key={file.id}>
                      <Checkbox
                        checked={selected.has(file.id)}
                        onCheckedChange={() => toggleSelected(file.id)}
                        aria-label={file.name}
                      />
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-3 text-start"
                        onClick={() => openSheet(file)}
                      >
                        <Icon
                          aria-hidden="true"
                          className="size-5 shrink-0 text-muted-foreground"
                        />
                        <span className="flex min-w-0 flex-col">
                          <span dir="auto" className="truncate font-medium">
                            {file.name}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {formatBytes(file.sizeBytes, locale)}
                            {' · '}
                            <time dateTime={file.createdAt}>
                              {formatDate(file.createdAt, locale, { dateStyle: 'medium' })}
                            </time>
                            {file.status === 'missing' ? (
                              <>
                                {' · '}
                                <span className="font-medium">{t('vault.locations.lost')}</span>
                              </>
                            ) : null}
                            {file.status === 'transferring' ? (
                              <>
                                {' · '}
                                <span className="font-medium">
                                  {t('vault.locations.transferring')}
                                </span>
                              </>
                            ) : null}
                          </span>
                        </span>
                      </button>
                      {file.understandingStatus === 'failed' ? (
                        <span className="shrink-0 text-xs text-destructive">
                          {t('vault.file.understandingFailed')}
                        </span>
                      ) : file.understandingStatus === 'pending' ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {t('vault.file.understandingPending')}
                        </span>
                      ) : null}
                      {file.origin === 'generated' ? (
                        <Sparkles aria-hidden="true" className="size-4 text-muted-foreground" />
                      ) : null}
                    </GroupedListRow>
                  )
                })}
              </GroupedList>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={openFile !== null}
        onOpenChange={(open) => {
          if (!open) {
            setOpenFile(null)
          }
        }}
      >
        <DialogContent>
          {openFile ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  <span dir="auto">{openFile.name}</span>
                </DialogTitle>
                <DialogDescription>
                  {t('vault.file.kind')}:{' '}
                  {openFile.mediaKind ? t(`vault.types.${openFile.mediaKind}`) : '—'}
                </DialogDescription>
              </DialogHeader>
              {openFile.status === 'missing' ? (
                <p className="text-sm font-medium">{t('vault.locations.lost')}</p>
              ) : null}
              {openFile.mediaKind === 'image' && !trashed && openFile.status === 'available' ? (
                <img
                  src={urlFor('vault.files.preview', { id: openFile.id })}
                  alt={openFile.name}
                  className="max-h-64 w-full rounded-lg object-contain"
                />
              ) : null}
              <dl className="flex flex-col gap-1 text-sm">
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">{t('vault.file.size')}</dt>
                  <dd>{formatBytes(openFile.sizeBytes, locale)}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">{t('vault.file.addedAt')}</dt>
                  <dd>
                    <time dateTime={openFile.createdAt}>
                      {formatDate(openFile.createdAt, locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </time>
                  </dd>
                </div>
              </dl>
              {openFile.understandingStatus === 'failed' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm text-destructive">{t('vault.file.understandingFailed')}</p>
                  <Form
                    route="vault.files.understandRetry"
                    routeParams={{ id: openFile.id }}
                    method="post"
                    options={{ preserveScroll: true }}
                    onSuccess={() => setOpenFile(null)}
                  >
                    <Button type="submit" variant="secondary" size="sm">
                      <RotateCcw aria-hidden="true" />
                      {t('vault.file.understandingRetry')}
                    </Button>
                  </Form>
                </div>
              ) : openFile.understandingStatus === 'pending' ? (
                <p className="text-sm text-muted-foreground">
                  {t('vault.file.understandingPending')}
                </p>
              ) : null}
              {!trashed && openFile.status !== 'missing' ? (
                <Form
                  key={openFile.id}
                  route="vault.files.rename"
                  routeParams={{ id: openFile.id }}
                  method="patch"
                  options={{ preserveScroll: true }}
                  onSuccess={() => setOpenFile(null)}
                >
                  <div className="flex items-center gap-2">
                    <Input
                      name="name"
                      value={renameText}
                      onChange={(event) => setRenameText(event.target.value)}
                      aria-label={t('vault.file.rename')}
                    />
                    <Button type="submit" size="sm">
                      {t('vault.folders.save')}
                    </Button>
                  </div>
                </Form>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  {t('vault.file.move')}
                  <Select
                    value={openFile.folderId ?? '__root__'}
                    onValueChange={(value) => {
                      router.patch(
                        urlFor('vault.files.move', { id: openFile.id }),
                        { folderId: value === '__root__' || value === null ? null : value },
                        { preserveScroll: true }
                      )
                      setOpenFile(null)
                    }}
                    items={[
                      { value: '__root__', label: t('vault.file.root') },
                      ...folders.map((folder) => ({ value: folder.id, label: folder.name })),
                    ]}
                  >
                    <SelectTrigger className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__root__">{t('vault.file.root')}</SelectItem>
                      {folders.map((folder) => (
                        <SelectItem key={folder.id} value={folder.id}>
                          {folder.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                {!trashed && openFile.status !== 'missing' ? (
                  <label className="flex items-center gap-2 text-sm">
                    {t('vault.locations.moveFile')}
                    <Select
                      onValueChange={(value) => {
                        if (value && value !== '__none__') {
                          router.post(
                            `/vault/files/${openFile.id}/transfer`,
                            { locationId: value },
                            { preserveScroll: true }
                          )
                          setOpenFile(null)
                        }
                      }}
                      items={locations
                        .filter(
                          (location) =>
                            location.id !== openFile.locationId && location.status === 'available'
                        )
                        .map((location) => ({
                          value: location.id,
                          label: locationName(location),
                        }))}
                    >
                      <SelectTrigger className="w-44">
                        <SelectValue placeholder={t('vault.locations.moveFile')} />
                      </SelectTrigger>
                      <SelectContent>
                        {locations
                          .filter(
                            (location) =>
                              location.id !== openFile.locationId && location.status === 'available'
                          )
                          .map((location) => (
                            <SelectItem key={location.id} value={location.id}>
                              {locationName(location)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </label>
                ) : null}
                <span className="ms-auto flex items-center gap-2">
                  {trashed ? (
                    <Form
                      route="vault.files.restore"
                      routeParams={{ id: openFile.id }}
                      method="post"
                      options={{ preserveScroll: true }}
                      onSuccess={() => setOpenFile(null)}
                    >
                      <Button type="submit" variant="secondary" size="sm">
                        <RotateCcw aria-hidden="true" />
                        {t('vault.file.restore')}
                      </Button>
                    </Form>
                  ) : openFile.status === 'missing' ? (
                    <>
                      <span
                        aria-disabled="true"
                        className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                      >
                        <Download aria-hidden="true" className="size-4 opacity-50" />
                        {t('vault.locations.lost')}
                      </span>
                      <Form
                        route="vault.files.trash"
                        routeParams={{ id: openFile.id }}
                        method="delete"
                        options={{ preserveScroll: true }}
                        onSuccess={() => setOpenFile(null)}
                      >
                        <Button type="submit" variant="destructive" size="sm">
                          <Trash2 aria-hidden="true" />
                          {t('vault.file.trash')}
                        </Button>
                      </Form>
                    </>
                  ) : openFile.status === 'transferring' ? (
                    <span
                      aria-disabled="true"
                      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                    >
                      <Download aria-hidden="true" className="size-4 opacity-50" />
                      {t('vault.locations.transferring')}
                    </span>
                  ) : (
                    <>
                      <a
                        href={urlFor('vault.files.download', { id: openFile.id })}
                        className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                      >
                        <Download aria-hidden="true" className="size-4" />
                        {t('vault.file.download')}
                      </a>
                      <Form
                        route="vault.files.trash"
                        routeParams={{ id: openFile.id }}
                        method="delete"
                        options={{ preserveScroll: true }}
                        onSuccess={() => setOpenFile(null)}
                      >
                        <Button type="submit" variant="destructive" size="sm">
                          <Trash2 aria-hidden="true" />
                          {t('vault.file.trash')}
                        </Button>
                      </Form>
                    </>
                  )}
                </span>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpenFile(null)}>
                <Plus aria-hidden="true" className="rotate-45" />
                {t('vault.file.close')}
              </Button>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={creatingFolder}
        onOpenChange={(open) => {
          if (!open) {
            setCreatingFolder(false)
          }
        }}
      >
        <DialogContent>
          <Form
            route="vault.folders.store"
            method="post"
            options={{ preserveScroll: true }}
            onSuccess={() => {
              setCreatingFolder(false)
              setFolderName('')
            }}
          >
            {({ processing }) => (
              <>
                <DialogHeader>
                  <DialogTitle>{t('vault.folders.create')}</DialogTitle>
                  <DialogDescription>{t('vault.folders.nameLabel')}</DialogDescription>
                </DialogHeader>
                <Input
                  name="name"
                  value={folderName}
                  onChange={(event) => setFolderName(event.target.value)}
                  required
                  aria-label={t('vault.folders.nameLabel')}
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={processing}
                    onClick={() => setCreatingFolder(false)}
                  >
                    {t('vault.folders.cancel')}
                  </Button>
                  <Button type="submit" disabled={processing}>
                    {t('vault.folders.save')}
                  </Button>
                </div>
              </>
            )}
          </Form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={addingLocation}
        onOpenChange={(open) => {
          if (!open) {
            setAddingLocation(false)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('vault.locations.add')}</DialogTitle>
            <DialogDescription>{t('vault.locations.addDescription')}</DialogDescription>
          </DialogHeader>
          {oauthSecrets.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('vault.locations.noSecrets')}</p>
          ) : (
            <>
              <SecretPicker
                label={t('vault.locations.accessSecret')}
                options={oauthSecrets.filter((secret) => secret.kind === 'oauth_access')}
                value={accessSecretId}
                onChange={setAccessSecretId}
              />
              <SecretPicker
                label={t('vault.locations.refreshSecret')}
                options={oauthSecrets.filter((secret) => secret.kind === 'oauth_refresh')}
                value={refreshSecretId}
                onChange={setRefreshSecretId}
              />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setAddingLocation(false)}>
                  {t('vault.locations.cancel')}
                </Button>
                <Button
                  type="button"
                  disabled={!accessSecretId || !refreshSecretId}
                  onClick={() => {
                    router.post(
                      '/vault/locations',
                      { accessSecretId, refreshSecretId },
                      {
                        preserveScroll: true,
                        onSuccess: () => setAddingLocation(false),
                      }
                    )
                  }}
                >
                  {t('vault.locations.add')}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={disconnectingLocation !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDisconnectingLocation(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('vault.locations.disconnectTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {disconnectingLocation
                ? t('vault.locations.disconnectDescription', {
                    count: disconnectingLocation.fileCount,
                  })
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {disconnectingLocation ? (
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setDisconnectingLocation(null)}>
                {t('vault.locations.cancel')}
              </AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  router.post(
                    `/vault/locations/${disconnectingLocation.id}/disconnect`,
                    { mode: 'abandon' },
                    { preserveScroll: true, onSuccess: () => setDisconnectingLocation(null) }
                  )
                }}
              >
                {t('vault.locations.abandon')}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  router.post(
                    `/vault/locations/${disconnectingLocation.id}/disconnect`,
                    { mode: 'move' },
                    { preserveScroll: true, onSuccess: () => setDisconnectingLocation(null) }
                  )
                }}
              >
                {t('vault.locations.moveAll')}
              </Button>
            </AlertDialogFooter>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deletingFolder !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingFolder(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('vault.folders.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('vault.folders.deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          {deletingFolder ? (
            <Form
              route="vault.folders.destroy"
              routeParams={{ id: deletingFolder.id }}
              method="delete"
              options={{ preserveScroll: true }}
              onSuccess={() => setDeletingFolder(null)}
            >
              {({ processing }) => (
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={processing}>
                    {t('vault.folders.cancel')}
                  </AlertDialogCancel>
                  <Button type="submit" variant="destructive" disabled={processing}>
                    {t('vault.folders.delete')}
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

VaultIndex.layout = [AppLayout]
