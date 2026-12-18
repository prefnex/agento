import type { HttpContext } from '@adonisjs/core/http'

export default class AdminController {
  async index({ response }: HttpContext) {
    // The instance-admin area lives on the instance settings screen;
    // `/admin` stays as the stable entry point (IAM-10, IAM-11).
    return response.redirect().toRoute('admin.instance.show')
  }
}
