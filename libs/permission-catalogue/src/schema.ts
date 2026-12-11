const text = { type: 'string', minLength: 1 };

export const permissionCatalogueSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    lastChange: {
      type: 'object',
      properties: { userId: text, userName: { type: 'string' }, at: { type: 'string', format: 'date-time' } },
      required: ['userId', 'userName', 'at'],
      additionalProperties: false,
    },
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: text, service: text, name: text, description: { type: 'string' } },
        required: ['id', 'service', 'name'],
        additionalProperties: false,
      },
    },
    permissions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: text,
          name: text,
          description: text,
          service: text,
          group: text,
          endpoints: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
                path: text,
              },
              required: ['method', 'path'],
              additionalProperties: false,
            },
          },
        },
        required: ['id', 'name', 'description', 'service', 'group', 'endpoints'],
        additionalProperties: false,
      },
    },
  },
  required: ['groups', 'permissions'],
  additionalProperties: false,
};
