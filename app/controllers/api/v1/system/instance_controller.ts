import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import InstanceInfoService from '#services/system/instance_info_service'

@inject()
export default class InstanceController {
  constructor(private instance: InstanceInfoService) {}

  async show({ serialize }: HttpContext) {
    return serialize(await this.instance.getInfo())
  }
}
