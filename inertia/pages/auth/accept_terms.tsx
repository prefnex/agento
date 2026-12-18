import { Head } from '@inertiajs/react'
import { Loader2 } from 'lucide-react'
import { Form } from '@adonisjs/inertia/react'
import AuthLayout from '~/layouts/auth'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'

interface AcceptTermsLegalProps {
  legal?: {
    termsVersion: string | null
    termsUrl: string | null
    privacyUrl: string | null
    changeSummary: string | null
  }
}

export default function AcceptTerms({ legal }: AcceptTermsLegalProps) {
  const { t } = useTranslation()

  return (
    <>
      <Head title={t('auth.terms.title')} />

      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('auth.terms.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('auth.terms.subtitle')}</p>
      </div>

      {legal?.changeSummary ? (
        <p className="mt-4 text-sm leading-normal">{legal.changeSummary}</p>
      ) : null}

      {(legal?.termsUrl || legal?.privacyUrl) && (
        <div className="mt-4 flex flex-col gap-2 text-sm">
          {legal.termsUrl ? (
            <a
              href={legal.termsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-brand underline-offset-4 hover:underline"
            >
              {t('auth.terms.termsLink')}
            </a>
          ) : null}
          {legal.privacyUrl ? (
            <a
              href={legal.privacyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-brand underline-offset-4 hover:underline"
            >
              {t('auth.terms.privacyLink')}
            </a>
          ) : null}
        </div>
      )}

      <Form route="terms.accept.store" className="mt-6">
        {({ processing }) => (
          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={processing}
            aria-busy={processing}
          >
            {processing ? (
              <>
                <Loader2 className="animate-spin" />
                {t('auth.terms.submitting')}
              </>
            ) : (
              t('auth.terms.accept')
            )}
          </Button>
        )}
      </Form>

      <Form route="session.destroy" className="mt-2">
        <Button type="submit" variant="ghost" size="lg" className="w-full">
          {t('common.actions.signOut')}
        </Button>
      </Form>
    </>
  )
}

AcceptTerms.layout = [AuthLayout]
