import { Head } from '@inertiajs/react'
import { Form } from '@adonisjs/inertia/react'
import { Clock, Lightbulb, Play, RefreshCw, X } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList, GroupedListRow } from '~/components/common/grouped_list'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type Idea = Data.Tasks.Idea

type PageProps = InertiaProps<{
  ideas: Idea[]
}>

/**
 * Assistant ideas (K054, TSK-13): what the assistant proposes from
 * what it knows. One tap starts the work through the normal K052
 * planning/goal path — the suggestion itself never executes.
 */
export default function Ideas({ ideas }: PageProps) {
  const { t, locale } = useTranslation()

  return (
    <AppLayout>
      <Head title={t('tasks.ideas.title')} />
      <PageHeader
        title={t('tasks.ideas.title')}
        actions={
          <Form route="tasks.ideas.refresh" method="post" options={{ preserveScroll: true }}>
            <Button type="submit" variant="secondary" size="sm">
              <RefreshCw aria-hidden="true" className="size-3.5" />
              {t('tasks.ideas.refresh')}
            </Button>
          </Form>
        }
      />
      <p className="text-sm text-muted-foreground">{t('tasks.ideas.subtitle')}</p>

      {ideas.length > 0 ? (
        <GroupedList>
          {ideas.map((idea) => (
            <GroupedListRow key={idea.id} className="items-start">
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                <span className="flex flex-wrap items-center gap-2">
                  <Lightbulb aria-hidden="true" className="size-4 text-brand" />
                  <span className="font-medium">{idea.title}</span>
                  <Badge variant="neutral">{idea.category}</Badge>
                </span>
                <p className="text-sm text-muted-foreground">{idea.body}</p>
                {idea.expiresAt ? (
                  <span className="text-xs text-muted-foreground">
                    {formatDate(idea.expiresAt, locale)}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <Form
                  route="tasks.ideas.start"
                  routeParams={{ id: idea.id }}
                  method="post"
                  options={{ preserveScroll: true }}
                >
                  <Button type="submit" size="sm">
                    <Play aria-hidden="true" className="size-3.5" />
                    {t('tasks.ideas.start')}
                  </Button>
                </Form>
                <Form
                  route="tasks.ideas.snooze"
                  routeParams={{ id: idea.id }}
                  method="post"
                  options={{ preserveScroll: true }}
                >
                  <input type="hidden" name="choice" value="tomorrow" />
                  <Button type="submit" variant="ghost" size="sm">
                    <Clock aria-hidden="true" className="size-3.5" />
                    {t('tasks.ideas.snoozeTomorrow')}
                  </Button>
                </Form>
                <Form
                  route="tasks.ideas.snooze"
                  routeParams={{ id: idea.id }}
                  method="post"
                  options={{ preserveScroll: true }}
                >
                  <input type="hidden" name="choice" value="week" />
                  <Button type="submit" variant="ghost" size="sm">
                    <Clock aria-hidden="true" className="size-3.5" />
                    {t('tasks.ideas.snoozeWeek')}
                  </Button>
                </Form>
                <Form
                  route="tasks.ideas.dismiss"
                  routeParams={{ id: idea.id }}
                  method="post"
                  options={{ preserveScroll: true }}
                >
                  <Button type="submit" variant="ghost" size="sm">
                    <X aria-hidden="true" className="size-3.5" />
                    {t('tasks.ideas.dismiss')}
                  </Button>
                </Form>
              </div>
            </GroupedListRow>
          ))}
        </GroupedList>
      ) : (
        <p className="text-sm text-muted-foreground">{t('tasks.ideas.empty')}</p>
      )}
    </AppLayout>
  )
}
