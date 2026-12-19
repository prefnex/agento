import ChannelIdentity from '#models/channel_identity'

/**
 * Instance-level identity lookups (CH-05): ingest resolves a sender by
 * `(channel, external_id)` before knowing which user, if any, it belongs
 * to, so these methods deliberately do not take a `userId`.
 */
export default class ChannelIdentityRepository {
  findByChannelAndExternalId(channel: string, externalId: string): Promise<ChannelIdentity | null> {
    return ChannelIdentity.query().where('channel', channel).where('externalId', externalId).first()
  }
}
