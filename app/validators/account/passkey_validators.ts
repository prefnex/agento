import vine from '@vinejs/vine'

const nonEmptyString = () => vine.string().trim().minLength(1)

const registrationResponseSchema = vine
  .object({
    id: nonEmptyString(),
    rawId: nonEmptyString(),
    type: nonEmptyString(),
    response: vine
      .object({
        attestationObject: nonEmptyString(),
        clientDataJSON: nonEmptyString(),
        transports: vine.array(vine.string()).optional(),
      })
      .allowUnknownProperties(),
  })
  .allowUnknownProperties()

const authenticationResponseSchema = vine
  .object({
    id: nonEmptyString(),
    rawId: nonEmptyString(),
    type: nonEmptyString(),
    response: vine
      .object({
        authenticatorData: nonEmptyString(),
        clientDataJSON: nonEmptyString(),
        signature: nonEmptyString(),
        userHandle: vine.string().nullable().optional(),
      })
      .allowUnknownProperties(),
  })
  .allowUnknownProperties()

export const verifyPasskeyRegistrationValidator = vine.create({
  name: vine.string().trim().maxLength(64).optional(),
  response: registrationResponseSchema,
})

export const verifyPasskeyAuthenticationValidator = vine.create({
  response: authenticationResponseSchema,
})
