import { Form } from '@adonisjs/inertia/react'
import type { ApprovalCardData, ApprovalDetail } from '~/components/chats/approval/approval_kinds'
import {
  DATE_KEYS,
  LONG_KEYS,
  ROLES,
  fromBoxValue,
  inOrder,
  isDayOnly,
  toBoxValue,
} from '~/components/chats/approval/approval_details'
import { Button } from '~/components/ui/button'
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'

/** Changes what will be done. The new version asks for its own approval (APR-14). */
export default function ApprovalEdit({
  card,
  onClose,
}: {
  card: ApprovalCardData
  onClose: () => void
}) {
  const { t } = useTranslation()
  const editable = inOrder(card.details ?? []).filter((detail) => detail.editable)
  const roles = ROLES.map((value) => ({
    value,
    label: t(`conversations.chats.approval.roles.${value}`),
  }))

  const box = ({ key, value }: ApprovalDetail, id: string) => {
    if (LONG_KEYS.has(key)) {
      return <Textarea id={id} name={key} defaultValue={value} rows={5} dir="auto" required />
    }
    if (DATE_KEYS.has(key)) {
      return (
        <Input
          id={id}
          name={key}
          type={isDayOnly(value) ? 'date' : 'datetime-local'}
          defaultValue={toBoxValue(value)}
          required
        />
      )
    }
    if (key === 'role') {
      return (
        <Select name={key} defaultValue={value} items={roles}>
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {roles.map((role) => (
              <SelectItem key={role.value} value={role.value}>
                {role.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )
    }
    return <Input id={id} name={key} defaultValue={value} dir="auto" required />
  }

  return (
    <Form
      route="approvals.decide"
      routeParams={{ id: card.id! }}
      method="post"
      options={{ preserveScroll: true }}
      transform={(values) => ({
        decision: 'edit',
        edits: Object.fromEntries(
          editable.map(({ key, value }) => {
            const next = String((values as Record<string, unknown>)[key] ?? value)
            return [key, DATE_KEYS.has(key) ? fromBoxValue(next, value) : next]
          })
        ),
      })}
      onSuccess={onClose}
      className="flex flex-col gap-3 px-4 pb-4"
    >
      {({ processing }) => (
        <>
          {editable.map((detail) => {
            const id = `${card.id}-${detail.key}`
            return (
              <Field key={detail.key}>
                <FieldLabel htmlFor={id}>
                  {t(`conversations.chats.card.fields.${detail.key}`)}
                </FieldLabel>
                {box(detail, id)}
              </Field>
            )
          })}
          <p className="text-muted-foreground text-xs">
            {t('conversations.chats.card.approvalEditHint')}
          </p>
          <div className="flex gap-2">
            <Button type="submit" disabled={processing} className="flex-1">
              {t('conversations.chats.card.approvalEditSave')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('conversations.chats.card.approvalEditCancel')}
            </Button>
          </div>
        </>
      )}
    </Form>
  )
}
