import type { ApplicationService } from '@adonisjs/core/types'
import { ConnectorRegistry } from '#contracts/connector'
import { ConnectorOAuthTransport } from '#contracts/connector_oauth_transport'
import StaticConnectorRegistry from '#integrations/connectors/connector_registry'
import AllyConnectorTransport from '#integrations/connectors/ally_connector_transport'
import { GmailClient } from '#contracts/gmail_client'
import GoogleGmailClient from '#integrations/connectors/gmail/google_gmail_client'
import { CalendarClient } from '#contracts/calendar_client'
import GoogleCalendarClient from '#integrations/connectors/google_calendar/google_calendar_client'
import { DriveClient } from '#contracts/drive_client'
import GoogleDriveClient from '#integrations/connectors/google_drive/google_drive_client'
import { NotionClient } from '#contracts/notion_client'
import NotionApiClient from '#integrations/connectors/notion/notion_api_client'
import { FacebookClient } from '#contracts/facebook_client'
import GraphFacebookClient from '#integrations/connectors/facebook/graph_facebook_client'

/**
 * Binds the connector framework contracts (K062, ARC-21): the static
 * registry of connector definitions and the Ally-backed OAuth
 * transport. Drivers are still created lazily per request from
 * resolved credentials (K062-Q1) — this provider registers no
 * provider app and touches no network at boot, so an instance with
 * zero connectors configured boots exactly as before (INT-09).
 */
export default class ConnectionsProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(ConnectorRegistry, () => new StaticConnectorRegistry())
    this.app.container.singleton(ConnectorOAuthTransport, () => new AllyConnectorTransport())
    // K063: the Gmail SDK client behind the GmailClient contract;
    // per-connection auth arrives with each call (K062 tokens).
    this.app.container.singleton(GmailClient, () => new GoogleGmailClient())
    // K064: the Calendar SDK client behind the CalendarClient contract.
    this.app.container.singleton(CalendarClient, () => new GoogleCalendarClient())
    // K065: the Drive v3 client behind the DriveClient contract;
    // per-connection auth arrives with each call (K062 tokens).
    this.app.container.singleton(DriveClient, () => new GoogleDriveClient())
    // K067: the Notion SDK client behind the NotionClient contract;
    // per-connection workspace-token auth arrives with each call.
    this.app.container.singleton(NotionClient, () => new NotionApiClient())
    // K066: the Graph API client behind the FacebookClient contract;
    // per-connection user auth arrives with each call (K062 tokens),
    // page tokens resolve inside the client at execution.
    this.app.container.singleton(FacebookClient, () => new GraphFacebookClient())
  }
}
