/**
 * Runs a Cortext ability through core's abilities client.
 *
 * Core ships `@wordpress/abilities` and `@wordpress/core-abilities` only as
 * script modules, declared as dynamic dependencies of the app bundle, so
 * they load the first time an action runs. `core-abilities` registers the
 * server abilities once its `ready` promise resolves.
 */
import { __ } from '@wordpress/i18n';

let client = null;

function loadClient() {
	if ( ! client ) {
		client = Promise.all( [
			// Resolved by the import map WordPress prints, not by the bundler.
			// eslint-disable-next-line import/no-unresolved
			import( /* webpackIgnore: true */ '@wordpress/abilities' ),
			// eslint-disable-next-line import/no-unresolved
			import( /* webpackIgnore: true */ '@wordpress/core-abilities' ),
		] )
			.then( async ( [ abilities, coreAbilities ] ) => {
				await coreAbilities.ready;
				return abilities;
			} )
			.catch( ( error ) => {
				client = null;
				throw error;
			} );
	}
	return client;
}

/**
 * Starts loading the abilities client so the first action doesn't wait for
 * it. A failure here is reported by the action that needs the client.
 */
export function preloadAbilities() {
	loadClient().catch( () => {} );
}

/**
 * @param {string} name  Ability name, such as `cortext/archive-document`.
 * @param {Object} input Ability input.
 * @return {Promise<*>} The ability's output.
 */
export async function runAbility( name, input ) {
	const { executeAbility, getAbility } = await loadClient();
	if ( ! getAbility( name ) ) {
		// The server abilities didn't load, and core loads them only once.
		throw new Error(
			__(
				"Couldn't run this action. Reload the page and try again.",
				'cortext'
			)
		);
	}
	return executeAbility( name, input );
}
