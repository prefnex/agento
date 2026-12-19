import { useState } from 'react'
import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Pencil } from 'lucide-react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Category = Data.Tasks.GoalCategory

type PageProps = InertiaProps<{
  categories: Category[]
  extensionPages: Array<{ key: string; labelKey: string; routeName: string; icon: string }>
}>

/**
 * Admin → Goal categories (K052, TSK-14): enable/disable, reorder
 * and per-locale labels for the ready goal categories. Disabled
 * categories disappear from the create flow; existing goals keep
 * theirs.
 */
export default function GoalCategories({ categories }: PageProps) {
  const { t, locale } = useTranslation()
  const [editing, setEditing] = useState<Category | null>(null)
  const [enabled, setEnabled] = useState(true)

  const openEdit = (category: Category) => {
    setEditing(category)
    setEnabled(category.enabled)
  }

  const label = (category: Category) =>
    category.label[locale] ?? category.label.en ?? category.label.ar ?? category.key

  return (
    <AdminLayout>
      <Head title={t('admin.goalCategories.title')} />
      <PageHeader
        title={t('admin.goalCategories.title')}
        subtitle={t('admin.goalCategories.subtitle')}
      />

      <GroupedList>
        {categories.map((category) => (
          <GroupedListRow key={category.id}>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{label(category)}</span>
                {!category.enabled ? (
                  <Badge variant="secondary">{t('admin.goalCategories.enabled')}: ✗</Badge>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">
                {t('admin.goalCategories.key')}: {category.key} ·{' '}
                {t('admin.goalCategories.sortOrder')}: {category.sortOrder} · {category.icon}
              </span>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(category)}>
              <Pencil aria-hidden="true" className="size-3.5" />
              {t('admin.goalCategories.edit')}
            </Button>
          </GroupedListRow>
        ))}
      </GroupedList>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          {editing ? (
            <Form
              key={editing.id}
              route="admin.goalCategories.update"
              routeParams={{ id: editing.id }}
              method="patch"
              options={{ preserveScroll: true }}
              onSuccess={() => setEditing(null)}
            >
              {({ processing }) => (
                <>
                  <DialogHeader>
                    <DialogTitle>{t('admin.goalCategories.edit')}</DialogTitle>
                    <DialogDescription>{editing.key}</DialogDescription>
                  </DialogHeader>
                  <div className="flex flex-col gap-3">
                    <Field>
                      <FieldLabel>{t('admin.goalCategories.labelAr')}</FieldLabel>
                      <Input name="labelAr" required defaultValue={editing.label.ar ?? ''} />
                    </Field>
                    <Field>
                      <FieldLabel>{t('admin.goalCategories.labelEn')}</FieldLabel>
                      <Input name="labelEn" required defaultValue={editing.label.en ?? ''} />
                    </Field>
                    <Field>
                      <FieldLabel>{t('admin.goalCategories.icon')}</FieldLabel>
                      <Input name="icon" required defaultValue={editing.icon} />
                    </Field>
                    <Field>
                      <FieldLabel>{t('admin.goalCategories.sortOrder')}</FieldLabel>
                      <Input
                        name="sortOrder"
                        type="number"
                        min={0}
                        step={1}
                        required
                        defaultValue={editing.sortOrder}
                      />
                    </Field>
                    <Field>
                      <FieldLabel>{t('admin.goalCategories.enabled')}</FieldLabel>
                      <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        aria-label={t('admin.goalCategories.enabled')}
                      />
                      <input type="hidden" name="enabled" value={enabled ? 'true' : 'false'} />
                    </Field>
                    <div className="flex items-center gap-2">
                      <Button type="submit" disabled={processing}>
                        {t('admin.goalCategories.save')}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                        {t('admin.goalCategories.cancel')}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </Form>
          ) : null}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  )
}
