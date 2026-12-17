import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type User from '#models/user'

export default class UserRepository {
  async findById(userId: string, trx?: TransactionClientContract): Promise<User | null> {
    // Lazy: the mail provider loads this before hash is bound at boot, so User must load lazily.
    const { default: UserModel } = await import('#models/user')
    return UserModel.query({ client: trx }).where('id', userId).first()
  }
}
