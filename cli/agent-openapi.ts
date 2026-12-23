import { z } from 'zod/v4';
import { actions, pathFields } from './agent-actions.ts';

function schema(type: z.ZodType) {
	const { $schema, ...rest } = z.toJSONSchema(type, { io: 'input' });
	return rest;
}

export function agentOpenApi(origin: string) {
	const url = new URL(origin);
	if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
		throw new Error('Supply only the HTTPS origin of your QuickMail instance.');
	}
	const paths: Record<string, Record<string, unknown>> = {};
	for (const action of actions) {
		const methods = paths[action.path] ??= {};
		const parameters = Object.entries({ ...pathFields(action), ...action.query }).map(([name, field]) => ({
			name, in: name === 'id' ? 'path' : 'query', required: !field.isOptional(), schema: schema(field)
		}));
		methods[action.method.toLowerCase()] = {
			operationId: action.name, summary: action.description, parameters,
			'x-openai-isConsequential': action.method !== 'GET',
			requestBody: action.body ? {
				required: true, content: { 'application/json': { schema: schema(z.object(action.body)) } }
			} : undefined,
			responses: { '2XX': { description: 'QuickMail JSON result. Check warnings for delivery issues.' },
				default: { description: 'QuickMail error including authorization or missing scope.' } }
		};
	}
	return {
		openapi: '3.1.0', info: { title: 'QuickMail agent mailbox', version: '1.0.0' },
		servers: [{ url: url.origin }], paths,
		components: { schemas: {}, securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
		security: [{ bearer: [] }]
	};
}

if (import.meta.main) {
	if (!process.argv[2]) throw new Error('Usage: bun cli/agent-openapi.ts https://mail.example.com');
	console.log(JSON.stringify(agentOpenApi(process.argv[2]), null, 2));
}
