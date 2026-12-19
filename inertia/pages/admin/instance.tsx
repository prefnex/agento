import { useState } from 'react'
import { Head, router } from '@inertiajs/react'
import { urlFor } from '~/client'
import { Form } from '@adonisjs/inertia/react'
import AdminLayout from '~/layouts/admin'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import PageHeader from '~/components/common/page_header'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'

const MAIL_TRANSPORTS = ['smtp', 'resend', 'brevo'] as const

export default function InstanceSettings({
  general,
  registration,
  legal,
  mail,
  security,
  lifecycle,
  taskCaps,
  retentionOptions,
  dataExportEnabled,
}: Data.Settings.AdminInstanceSettings) {
  const { t } = useTranslation()
  const [registrationOpen, setRegistrationOpen] = useState(registration.open)
  const [requireTwoFactorForAll, setRequireTwoFactorForAll] = useState(
    security.requireTwoFactorForAll
  )
  const [requireTwoFactorForAdmins, setRequireTwoFactorForAdmins] = useState(
    security.requireTwoFactorForAdmins ?? true
  )
  const [requireTerms, setRequireTerms] = useState(legal.requireTerms)
  const mailValue = mail.configured ? mail : null
  const [mailSecure, setMailSecure] = useState(mailValue?.secure ?? false)
  const mailFromEnv = mail.configured && mail.source === 'env'

  return (
    <>
      <Head title={t('admin.title')} />

      <PageHeader title={t('admin.title')} />
      <p className="text-sm text-muted-foreground">{t('admin.subtitle')}</p>

      <div className="flex flex-col gap-8">
        <Form route="admin.instance.general.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.general.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="productName">
                        {t('admin.general.productName.label')}
                      </FieldLabel>
                      <Input
                        id="productName"
                        name="productName"
                        type="text"
                        dir="auto"
                        defaultValue={general.productName}
                        aria-invalid={allErrors.productName ? 'true' : 'false'}
                        aria-describedby={
                          allErrors.productName ? 'productName-error' : 'productName-hint'
                        }
                      />
                      <FieldDescription id="productName-hint">
                        {t('admin.general.productName.hint')}
                      </FieldDescription>
                      {allErrors.productName && (
                        <FieldError id="productName-error">{allErrors.productName}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.general.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.instance.registration.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.registration.title')}>
                  <GroupedListRow>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <FieldLabel htmlFor="registrationOpen">
                        {t('admin.registration.open.label')}
                      </FieldLabel>
                      <FieldDescription>{t('admin.registration.open.hint')}</FieldDescription>
                      {allErrors.open && (
                        <FieldError id="registrationOpen-error">{allErrors.open}</FieldError>
                      )}
                    </div>
                    <input type="hidden" name="open" value={registrationOpen ? 'true' : 'false'} />
                    <Switch
                      id="registrationOpen"
                      checked={registrationOpen}
                      onCheckedChange={(checked) => setRegistrationOpen(checked)}
                      aria-invalid={allErrors.open ? 'true' : 'false'}
                      aria-describedby={allErrors.open ? 'registrationOpen-error' : undefined}
                    />
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.registration.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.instance.security.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.security.title')}>
                  <GroupedListRow>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <FieldLabel htmlFor="requireTwoFactorForAll">
                        {t('admin.security.requireTwoFactorForAll.label')}
                      </FieldLabel>
                      <FieldDescription>
                        {t('admin.security.requireTwoFactorForAll.hint')}
                      </FieldDescription>
                      {allErrors.requireTwoFactorForAll && (
                        <FieldError id="requireTwoFactorForAll-error">
                          {allErrors.requireTwoFactorForAll}
                        </FieldError>
                      )}
                    </div>
                    <input
                      type="hidden"
                      name="requireTwoFactorForAll"
                      value={requireTwoFactorForAll ? 'true' : 'false'}
                    />
                    <Switch
                      id="requireTwoFactorForAll"
                      checked={requireTwoFactorForAll}
                      onCheckedChange={(checked) => setRequireTwoFactorForAll(checked)}
                      aria-invalid={allErrors.requireTwoFactorForAll ? 'true' : 'false'}
                      aria-describedby={
                        allErrors.requireTwoFactorForAll
                          ? 'requireTwoFactorForAll-error'
                          : undefined
                      }
                    />
                  </GroupedListRow>

                  <GroupedListRow>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <FieldLabel htmlFor="requireTwoFactorForAdmins">
                        {t('admin.security.requireTwoFactorForAdmins.label')}
                      </FieldLabel>
                      <FieldDescription>
                        {t('admin.security.requireTwoFactorForAdmins.hint')}
                      </FieldDescription>
                      {allErrors.requireTwoFactorForAdmins && (
                        <FieldError id="requireTwoFactorForAdmins-error">
                          {allErrors.requireTwoFactorForAdmins}
                        </FieldError>
                      )}
                    </div>
                    <input
                      type="hidden"
                      name="requireTwoFactorForAdmins"
                      value={requireTwoFactorForAdmins ? 'true' : 'false'}
                    />
                    <Switch
                      id="requireTwoFactorForAdmins"
                      checked={requireTwoFactorForAdmins}
                      onCheckedChange={(checked) => setRequireTwoFactorForAdmins(checked)}
                      aria-invalid={allErrors.requireTwoFactorForAdmins ? 'true' : 'false'}
                      aria-describedby={
                        allErrors.requireTwoFactorForAdmins
                          ? 'requireTwoFactorForAdmins-error'
                          : undefined
                      }
                    />
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.security.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.instance.lifecycle.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.lifecycle.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="closureGraceDays">
                        {t('admin.lifecycle.closureGraceDays.label')}
                      </FieldLabel>
                      <Input
                        id="closureGraceDays"
                        name="closureGraceDays"
                        type="number"
                        min={1}
                        max={365}
                        defaultValue={lifecycle?.closureGraceDays ?? 30}
                        aria-invalid={allErrors.closureGraceDays ? 'true' : 'false'}
                        aria-describedby={
                          allErrors.closureGraceDays
                            ? 'closureGraceDays-error'
                            : 'closureGraceDays-hint'
                        }
                      />
                      <FieldDescription id="closureGraceDays-hint">
                        {t('admin.lifecycle.closureGraceDays.hint')}
                      </FieldDescription>
                      {allErrors.closureGraceDays && (
                        <FieldError id="closureGraceDays-error">
                          {allErrors.closureGraceDays}
                        </FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.lifecycle.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.instance.taskCaps.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.taskCaps.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="taskMaxSteps">
                        {t('admin.taskCaps.maxSteps.label')}
                      </FieldLabel>
                      <Input
                        id="taskMaxSteps"
                        name="taskMaxSteps"
                        type="number"
                        min={1}
                        max={1000}
                        defaultValue={taskCaps?.maxSteps ?? 25}
                        aria-invalid={allErrors.taskMaxSteps ? 'true' : 'false'}
                      />
                      <FieldDescription>{t('admin.taskCaps.maxSteps.hint')}</FieldDescription>
                      {allErrors.taskMaxSteps && <FieldError>{allErrors.taskMaxSteps}</FieldError>}
                    </Field>
                  </GroupedListRow>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="taskMaxSeconds">
                        {t('admin.taskCaps.maxSeconds.label')}
                      </FieldLabel>
                      <Input
                        id="taskMaxSeconds"
                        name="taskMaxSeconds"
                        type="number"
                        min={60}
                        max={604800}
                        defaultValue={taskCaps?.maxSeconds ?? 14400}
                        aria-invalid={allErrors.taskMaxSeconds ? 'true' : 'false'}
                      />
                      <FieldDescription>{t('admin.taskCaps.maxSeconds.hint')}</FieldDescription>
                      {allErrors.taskMaxSeconds && (
                        <FieldError>{allErrors.taskMaxSeconds}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="taskStepMaxAttempts">
                        {t('admin.taskCaps.maxAttempts.label')}
                      </FieldLabel>
                      <Input
                        id="taskStepMaxAttempts"
                        name="taskStepMaxAttempts"
                        type="number"
                        min={1}
                        max={20}
                        defaultValue={taskCaps?.maxStepAttempts ?? 3}
                        aria-invalid={allErrors.taskStepMaxAttempts ? 'true' : 'false'}
                      />
                      <FieldDescription>{t('admin.taskCaps.maxAttempts.hint')}</FieldDescription>
                      {allErrors.taskStepMaxAttempts && (
                        <FieldError>{allErrors.taskStepMaxAttempts}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="taskMaxCostUsd">
                        {t('admin.taskCaps.maxCostUsd.label')}
                      </FieldLabel>
                      <Input
                        id="taskMaxCostUsd"
                        name="taskMaxCostUsd"
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="—"
                        defaultValue={taskCaps?.maxCostUsd ?? ''}
                        aria-invalid={allErrors.taskMaxCostUsd ? 'true' : 'false'}
                      />
                      <FieldDescription>{t('admin.taskCaps.maxCostUsd.hint')}</FieldDescription>
                      {allErrors.taskMaxCostUsd && (
                        <FieldError>{allErrors.taskMaxCostUsd}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="taskConcurrencyDefault">
                        {t('admin.taskCaps.concurrencyDefault.label')}
                      </FieldLabel>
                      <Input
                        id="taskConcurrencyDefault"
                        name="taskConcurrencyDefault"
                        type="number"
                        min={1}
                        max={50}
                        step={1}
                        placeholder="—"
                        defaultValue={taskCaps?.concurrencyDefault ?? ''}
                        aria-invalid={allErrors.taskConcurrencyDefault ? 'true' : 'false'}
                      />
                      <FieldDescription>
                        {t('admin.taskCaps.concurrencyDefault.hint')}
                      </FieldDescription>
                      {allErrors.taskConcurrencyDefault && (
                        <FieldError>{allErrors.taskConcurrencyDefault}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.taskCaps.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.instance.retentionOptions.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>
            const optionsText = (retentionOptions?.options ?? []).length
              ? (retentionOptions.options ?? [])
                  .map((option) => (option === null ? 'forever' : String(option)))
                  .join(', ')
              : '30, 90, 365, forever'

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.retentionOptions.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="retentionOptionsText">
                        {t('admin.retentionOptions.optionsText.label')}
                      </FieldLabel>
                      <Input
                        id="retentionOptionsText"
                        name="optionsText"
                        type="text"
                        dir="ltr"
                        defaultValue={optionsText}
                        aria-invalid={allErrors.optionsText ? 'true' : 'false'}
                        aria-describedby={
                          allErrors.optionsText
                            ? 'retentionOptionsText-error'
                            : 'retentionOptionsText-hint'
                        }
                      />
                      <FieldDescription id="retentionOptionsText-hint">
                        {t('admin.retentionOptions.optionsText.hint')}
                      </FieldDescription>
                      {allErrors.optionsText && (
                        <FieldError id="retentionOptionsText-error">
                          {allErrors.optionsText}
                        </FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="retentionDefaultDays">
                        {t('admin.retentionOptions.defaultDays.label')}
                      </FieldLabel>
                      <Input
                        id="retentionDefaultDays"
                        name="defaultDays"
                        type="number"
                        min={1}
                        max={3650}
                        defaultValue={retentionOptions?.defaultDays ?? 365}
                        aria-invalid={allErrors.defaultDays ? 'true' : 'false'}
                        aria-describedby={
                          allErrors.defaultDays
                            ? 'retentionDefaultDays-error'
                            : 'retentionDefaultDays-hint'
                        }
                      />
                      <FieldDescription id="retentionDefaultDays-hint">
                        {t('admin.retentionOptions.defaultDays.hint')}
                      </FieldDescription>
                      {allErrors.defaultDays && (
                        <FieldError id="retentionDefaultDays-error">
                          {allErrors.defaultDays}
                        </FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                  <GroupedListRow>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-medium">
                        {t('admin.retentionOptions.dataExport.label')}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {t('admin.retentionOptions.dataExport.hint')}
                      </span>
                    </span>
                    <Switch
                      checked={dataExportEnabled ?? true}
                      aria-label={t('admin.retentionOptions.dataExport.label')}
                      onCheckedChange={(checked) => {
                        router.patch(urlFor('admin.instance.dataExport.update'), {
                          enabled: checked,
                        })
                      }}
                    />
                  </GroupedListRow>
                </GroupedList>
                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.retentionOptions.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <Form route="admin.instance.legal.update">
          {({ errors, processing }) => {
            const allErrors = errors as Record<string, string>
            const summaryArError = allErrors['changeSummary.ar'] ?? allErrors.changeSummaryAr
            const summaryEnError = allErrors['changeSummary.en'] ?? allErrors.changeSummaryEn

            return (
              <div className="flex flex-col gap-4">
                <GroupedList title={t('admin.legal.title')}>
                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="minimumAge">
                        {t('admin.legal.minimumAge.label')}
                      </FieldLabel>
                      <Input
                        id="minimumAge"
                        name="minimumAge"
                        type="number"
                        min={1}
                        max={120}
                        defaultValue={legal.minimumAge}
                        aria-invalid={allErrors.minimumAge ? 'true' : 'false'}
                        aria-describedby={allErrors.minimumAge ? 'minimumAge-error' : undefined}
                      />
                      {allErrors.minimumAge && (
                        <FieldError id="minimumAge-error">{allErrors.minimumAge}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <FieldLabel htmlFor="requireTerms">
                        {t('admin.legal.requireTerms.label')}
                      </FieldLabel>
                      <FieldDescription>{t('admin.legal.requireTerms.hint')}</FieldDescription>
                      {allErrors.requireTerms && (
                        <FieldError id="requireTerms-error">{allErrors.requireTerms}</FieldError>
                      )}
                    </div>
                    <input
                      type="hidden"
                      name="requireTerms"
                      value={requireTerms ? 'true' : 'false'}
                    />
                    <Switch
                      id="requireTerms"
                      checked={requireTerms}
                      onCheckedChange={(checked) => setRequireTerms(checked)}
                      aria-invalid={allErrors.requireTerms ? 'true' : 'false'}
                      aria-describedby={allErrors.requireTerms ? 'requireTerms-error' : undefined}
                    />
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="termsVersion">
                        {t('admin.legal.termsVersion.label')}
                      </FieldLabel>
                      <Input
                        id="termsVersion"
                        name="termsVersion"
                        type="text"
                        dir="ltr"
                        defaultValue={legal.termsVersion ?? ''}
                        aria-invalid={allErrors.termsVersion ? 'true' : 'false'}
                        aria-describedby={allErrors.termsVersion ? 'termsVersion-error' : undefined}
                      />
                      {allErrors.termsVersion && (
                        <FieldError id="termsVersion-error">{allErrors.termsVersion}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="termsUrl">{t('admin.legal.termsUrl.label')}</FieldLabel>
                      <Input
                        id="termsUrl"
                        name="termsUrl"
                        type="url"
                        dir="ltr"
                        placeholder="https://example.com/terms"
                        defaultValue={legal.termsUrl ?? ''}
                        aria-invalid={allErrors.termsUrl ? 'true' : 'false'}
                        aria-describedby={allErrors.termsUrl ? 'termsUrl-error' : undefined}
                      />
                      {allErrors.termsUrl && (
                        <FieldError id="termsUrl-error">{allErrors.termsUrl}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="privacyUrl">
                        {t('admin.legal.privacyUrl.label')}
                      </FieldLabel>
                      <Input
                        id="privacyUrl"
                        name="privacyUrl"
                        type="url"
                        dir="ltr"
                        placeholder="https://example.com/privacy"
                        defaultValue={legal.privacyUrl ?? ''}
                        aria-invalid={allErrors.privacyUrl ? 'true' : 'false'}
                        aria-describedby={allErrors.privacyUrl ? 'privacyUrl-error' : undefined}
                      />
                      {allErrors.privacyUrl && (
                        <FieldError id="privacyUrl-error">{allErrors.privacyUrl}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="changeSummaryAr">
                        {t('admin.legal.changeSummaryAr.label')}
                      </FieldLabel>
                      <Textarea
                        id="changeSummaryAr"
                        name="changeSummaryAr"
                        dir="auto"
                        defaultValue={legal.changeSummary?.ar ?? ''}
                        aria-invalid={summaryArError ? 'true' : 'false'}
                        aria-describedby={summaryArError ? 'changeSummaryAr-error' : undefined}
                      />
                      {summaryArError && (
                        <FieldError id="changeSummaryAr-error">{summaryArError}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>

                  <GroupedListRow>
                    <Field>
                      <FieldLabel htmlFor="changeSummaryEn">
                        {t('admin.legal.changeSummaryEn.label')}
                      </FieldLabel>
                      <Textarea
                        id="changeSummaryEn"
                        name="changeSummaryEn"
                        dir="auto"
                        defaultValue={legal.changeSummary?.en ?? ''}
                        aria-invalid={summaryEnError ? 'true' : 'false'}
                        aria-describedby={summaryEnError ? 'changeSummaryEn-error' : undefined}
                      />
                      {summaryEnError && (
                        <FieldError id="changeSummaryEn-error">{summaryEnError}</FieldError>
                      )}
                    </Field>
                  </GroupedListRow>
                </GroupedList>

                <div className="flex justify-end">
                  <Button type="submit" disabled={processing} aria-busy={processing}>
                    {t('admin.legal.save')}
                  </Button>
                </div>
              </div>
            )
          }}
        </Form>

        <div className="flex flex-col gap-4">
          {mailFromEnv ? (
            <Alert variant="info">
              <AlertDescription>{t('admin.mail.envNotice')}</AlertDescription>
            </Alert>
          ) : null}

          <Form route="admin.instance.mail.update">
            {({ errors, processing }) => {
              const allErrors = errors as Record<string, string>

              return (
                <div className="flex flex-col gap-4">
                  <GroupedList title={t('admin.mail.title')}>
                    <fieldset disabled={mailFromEnv} className="contents">
                      <GroupedListRow>
                        <Field>
                          <FieldLabel htmlFor="mailTransport">
                            {t('admin.mail.transport.label')}
                          </FieldLabel>
                          <Select
                            name="transport"
                            defaultValue={mailValue?.transport ?? 'smtp'}
                            disabled={mailFromEnv}
                            items={MAIL_TRANSPORTS.map((transport) => ({
                              value: transport,
                              label: t(`admin.mail.transport.${transport}`),
                            }))}
                          >
                            <SelectTrigger
                              id="mailTransport"
                              disabled={mailFromEnv}
                              aria-invalid={allErrors.transport ? 'true' : 'false'}
                              aria-describedby={
                                allErrors.transport ? 'mailTransport-error' : undefined
                              }
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {MAIL_TRANSPORTS.map((transport) => (
                                <SelectItem key={transport} value={transport}>
                                  {t(`admin.mail.transport.${transport}`)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {allErrors.transport && (
                            <FieldError id="mailTransport-error">{allErrors.transport}</FieldError>
                          )}
                        </Field>
                      </GroupedListRow>

                      <GroupedListRow>
                        <div className="grid w-full gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="mailHost">{t('admin.mail.host.label')}</FieldLabel>
                            <Input
                              id="mailHost"
                              name="host"
                              type="text"
                              dir="ltr"
                              defaultValue={mailValue?.host ?? ''}
                              aria-invalid={allErrors.host ? 'true' : 'false'}
                              aria-describedby={allErrors.host ? 'mailHost-error' : undefined}
                            />
                            {allErrors.host && (
                              <FieldError id="mailHost-error">{allErrors.host}</FieldError>
                            )}
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="mailPort">{t('admin.mail.port.label')}</FieldLabel>
                            <Input
                              id="mailPort"
                              name="port"
                              type="number"
                              dir="ltr"
                              min={1}
                              max={65535}
                              defaultValue={mailValue?.port ?? ''}
                              aria-invalid={allErrors.port ? 'true' : 'false'}
                              aria-describedby={allErrors.port ? 'mailPort-error' : undefined}
                            />
                            {allErrors.port && (
                              <FieldError id="mailPort-error">{allErrors.port}</FieldError>
                            )}
                          </Field>
                        </div>
                      </GroupedListRow>

                      <GroupedListRow>
                        <FieldLabel htmlFor="mailSecure">{t('admin.mail.secure.label')}</FieldLabel>
                        <input type="hidden" name="secure" value={mailSecure ? 'true' : 'false'} />
                        <Switch
                          id="mailSecure"
                          checked={mailSecure}
                          disabled={mailFromEnv}
                          onCheckedChange={(checked) => setMailSecure(checked)}
                          aria-invalid={allErrors.secure ? 'true' : 'false'}
                          aria-describedby={allErrors.secure ? 'mailSecure-error' : undefined}
                        />
                      </GroupedListRow>

                      <GroupedListRow>
                        <Field>
                          <FieldLabel htmlFor="mailUser">{t('admin.mail.user.label')}</FieldLabel>
                          <Input
                            id="mailUser"
                            name="user"
                            type="text"
                            dir="auto"
                            autoComplete="username"
                            defaultValue={mailValue?.user ?? ''}
                            aria-invalid={allErrors.user ? 'true' : 'false'}
                            aria-describedby={allErrors.user ? 'mailUser-error' : undefined}
                          />
                          {allErrors.user && (
                            <FieldError id="mailUser-error">{allErrors.user}</FieldError>
                          )}
                        </Field>
                      </GroupedListRow>

                      <GroupedListRow>
                        <Field>
                          <FieldLabel htmlFor="mailSecret">
                            {t('admin.mail.secret.label')}
                          </FieldLabel>
                          <Input
                            id="mailSecret"
                            name="secret"
                            type="password"
                            dir="ltr"
                            autoComplete="new-password"
                            placeholder={
                              mailValue?.hasSecret
                                ? t('admin.mail.secret.keptPlaceholder')
                                : t('admin.mail.secret.placeholder')
                            }
                            aria-invalid={allErrors.secret ? 'true' : 'false'}
                            aria-describedby={allErrors.secret ? 'mailSecret-error' : undefined}
                          />
                          {allErrors.secret && (
                            <FieldError id="mailSecret-error">{allErrors.secret}</FieldError>
                          )}
                        </Field>
                      </GroupedListRow>

                      <GroupedListRow>
                        <div className="grid w-full gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="mailFromName">
                              {t('admin.mail.fromName.label')}
                            </FieldLabel>
                            <Input
                              id="mailFromName"
                              name="fromName"
                              type="text"
                              dir="auto"
                              defaultValue={mailValue?.fromName ?? ''}
                              aria-invalid={allErrors.fromName ? 'true' : 'false'}
                              aria-describedby={
                                allErrors.fromName ? 'mailFromName-error' : undefined
                              }
                            />
                            {allErrors.fromName && (
                              <FieldError id="mailFromName-error">{allErrors.fromName}</FieldError>
                            )}
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="mailFromAddress">
                              {t('admin.mail.fromAddress.label')}
                            </FieldLabel>
                            <Input
                              id="mailFromAddress"
                              name="fromAddress"
                              type="email"
                              dir="ltr"
                              defaultValue={mailValue?.fromAddress ?? ''}
                              aria-invalid={allErrors.fromAddress ? 'true' : 'false'}
                              aria-describedby={
                                allErrors.fromAddress ? 'mailFromAddress-error' : undefined
                              }
                            />
                            {allErrors.fromAddress && (
                              <FieldError id="mailFromAddress-error">
                                {allErrors.fromAddress}
                              </FieldError>
                            )}
                          </Field>
                        </div>
                      </GroupedListRow>

                      <GroupedListRow>
                        <Field>
                          <FieldLabel htmlFor="mailBaseUrl">
                            {t('admin.mail.baseUrl.label')}
                          </FieldLabel>
                          <Input
                            id="mailBaseUrl"
                            name="baseUrl"
                            type="url"
                            dir="ltr"
                            defaultValue={mailValue?.baseUrl ?? ''}
                            aria-invalid={allErrors.baseUrl ? 'true' : 'false'}
                            aria-describedby={allErrors.baseUrl ? 'mailBaseUrl-error' : undefined}
                          />
                          {allErrors.baseUrl && (
                            <FieldError id="mailBaseUrl-error">{allErrors.baseUrl}</FieldError>
                          )}
                        </Field>
                      </GroupedListRow>
                    </fieldset>
                  </GroupedList>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      disabled={processing || mailFromEnv}
                      aria-busy={processing}
                    >
                      {t('admin.mail.save')}
                    </Button>
                  </div>
                </div>
              )
            }}
          </Form>

          <Form route="admin.instance.mail.test">
            {({ errors, processing }) => {
              const allErrors = errors as Record<string, string>

              return (
                <div className="flex flex-col gap-4">
                  <GroupedList title={t('admin.mail.test.title')}>
                    <GroupedListRow>
                      <Field>
                        <FieldLabel htmlFor="testToAddress">
                          {t('admin.mail.test.toAddress.label')}
                        </FieldLabel>
                        <Input
                          id="testToAddress"
                          name="toAddress"
                          type="email"
                          dir="ltr"
                          autoComplete="email"
                          aria-invalid={allErrors.toAddress ? 'true' : 'false'}
                          aria-describedby={allErrors.toAddress ? 'testToAddress-error' : undefined}
                        />
                        {allErrors.toAddress && (
                          <FieldError id="testToAddress-error">{allErrors.toAddress}</FieldError>
                        )}
                      </Field>
                    </GroupedListRow>
                  </GroupedList>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={processing}
                      aria-busy={processing}
                    >
                      {t('admin.mail.test.submit')}
                    </Button>
                  </div>
                </div>
              )
            }}
          </Form>
        </div>
      </div>
    </>
  )
}

InstanceSettings.layout = [AdminLayout]
