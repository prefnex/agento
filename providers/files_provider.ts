import type { ApplicationService } from '@adonisjs/core/types'
import AiGateway from '#contracts/ai_gateway'
import FileExtractor from '#contracts/file_extractor'
import FileExtractorDispatcher from '#integrations/files/file_extractor_dispatcher'
import TelegramFileDownloader from '#contracts/telegram_file_downloader'
import TelegramFileFetcher from '#integrations/telegram/telegram_file_fetcher'
import TelegramConfigService from '#services/channels/telegram_config_service'

/**
 * Binds the file-reading seam (T304, ARC-21): services depend on
 * {@link FileExtractor} and {@link TelegramFileDownloader} contracts;
 * the implementations stay in `app/integrations/files/` and
 * `app/integrations/telegram/`. The dispatcher resolves the gateway
 * lazily so provider boot never captures the AI graph.
 */
export default class FilesServiceProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(FileExtractor, async () => {
      return new FileExtractorDispatcher(await this.app.container.make(AiGateway))
    })
    this.app.container.singleton(TelegramFileDownloader, () => {
      return new TelegramFileFetcher(async () => {
        const config = await this.app.container.make(TelegramConfigService)
        return config.getBotToken()
      })
    })
  }
}
