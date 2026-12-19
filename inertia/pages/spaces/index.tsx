import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form, Link } from '@adonisjs/inertia/react'
import { FolderOpen, Plus } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import EmptyState from '~/components/common/empty_state'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type SpaceItem = Data.Spaces.Space

type PageProps = InertiaProps<{
  spaces: SpaceItem[]
  pageMessages: Record<string, string>
}>

/**
 * Spaces list (K071, screens §3.16): page header with the
 * new-space action, interactive cards in a grid (name,
 * description, item count, last updated), and the empty state
 * when there are no spaces yet. The create dialog posts to the
 * K069 store endpoint (name + short description, SPC-01).
 */
export default function SpacesIndex({ spaces }: PageProps) {
  const { t, locale } = useTranslation()
  const [creating, setCreating] = useState(false)

  return (
    <>
      <Head title={t('spaces.title')} />
      <div className="flex flex-col gap-2">
        <PageHeader
          title={t('spaces.title')}
          actions={
            <Button type="button" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" className="size-4" />
              {t('spaces.list.newSpace')}
            </Button>
          }
        />
        <p className="text-sm text-muted-foreground">{t('spaces.description')}</p>
      </div>

      {spaces.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="size-12" />}
          title={t('spaces.empty.title')}
          description={t('spaces.empty.description')}
        >
          <Button type="button" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            {t('spaces.empty.action')}
          </Button>
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {spaces.map((space) => (
            <Link
              key={space.id}
              route="spaces.show"
              routeParams={{ id: space.id }}
              className="block"
            >
              <Card variant="interactive" className="h-full">
                <CardHeader>
                  <CardTitle>
                    <span dir="auto">{space.name}</span>
                  </CardTitle>
                  {space.description ? (
                    <CardDescription>
                      <span dir="auto" className="line-clamp-2">
                        {space.description}
                      </span>
                    </CardDescription>
                  ) : null}
                </CardHeader>
                <CardContent>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>{t('spaces.list.itemCount', { count: space.itemCount })}</span>
                    {space.updatedAt ? (
                      <span>
                        {t('spaces.list.updated')}{' '}
                        <time dateTime={space.updatedAt}>
                          {formatDate(space.updatedAt, locale, { dateStyle: 'medium' })}
                        </time>
                      </span>
                    ) : null}
                  </span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
          }
        }}
      >
        <DialogContent>
          <Form
            route="spaces.store"
            method="post"
            options={{ preserveScroll: true }}
            onSuccess={() => setCreating(false)}
          >
            {({ processing }) => (
              <>
                <DialogHeader>
                  <DialogTitle>{t('spaces.create.title')}</DialogTitle>
                  <DialogDescription>{t('spaces.description')}</DialogDescription>
                </DialogHeader>
                <Field>
                  <FieldLabel htmlFor="space-name">{t('spaces.create.nameLabel')}</FieldLabel>
                  <Input
                    id="space-name"
                    name="name"
                    required
                    maxLength={200}
                    dir="auto"
                    placeholder={t('spaces.create.namePlaceholder')}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="space-description">
                    {t('spaces.create.descriptionLabel')}
                  </FieldLabel>
                  <Textarea
                    id="space-description"
                    name="description"
                    rows={3}
                    maxLength={2000}
                    dir="auto"
                    placeholder={t('spaces.create.descriptionPlaceholder')}
                  />
                </Field>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={processing}
                    onClick={() => setCreating(false)}
                  >
                    {t('spaces.create.cancel')}
                  </Button>
                  <Button type="submit" disabled={processing}>
                    {t('spaces.create.submit')}
                  </Button>
                </div>
              </>
            )}
          </Form>
        </DialogContent>
      </Dialog>
    </>
  )
}

SpacesIndex.layout = [AppLayout]
