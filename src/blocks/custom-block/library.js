// The custom blocks installed on the site, shared by every block on screen.
// The page brings the list along, so the slash menu has them from the start.
import apiFetch from '@wordpress/api-fetch';
import {
	registerBlockVariation,
	unregisterBlockVariation,
} from '@wordpress/blocks';
import { useSyncExternalStore } from '@wordpress/element';

const BLOCK_NAME = 'cortext/custom-block';
const PATH = '/cortext/v1/custom-blocks';

let blocks = window.cortextSettings?.customBlocks ?? [];
const listeners = new Set();
const codeRequests = new Map();

const variationName = ( name ) => `cortext-custom-${ name }`;

// Each installed block shows in the inserter under its own title.
function registerVariation( { name, title, description } ) {
	registerBlockVariation( BLOCK_NAME, {
		name: variationName( name ),
		title,
		description,
		attributes: { name, title },
		scope: [ 'inserter' ],
		isActive: [ 'name' ],
	} );
}

export function registerInstalledVariations() {
	blocks.forEach( registerVariation );
}

function setBlocks( next ) {
	blocks = next;
	listeners.forEach( ( listener ) => listener() );
}

function keep( block ) {
	unregisterBlockVariation( BLOCK_NAME, variationName( block.name ) );
	registerVariation( block );
	setBlocks( [
		...blocks.filter( ( { name } ) => name !== block.name ),
		block,
	] );
	return block;
}

export function useInstalledBlocks() {
	return useSyncExternalStore(
		( listener ) => {
			listeners.add( listener );
			return () => listeners.delete( listener );
		},
		() => blocks
	);
}

export const checkBlock = ( url ) =>
	apiFetch( { path: `${ PATH }/check`, method: 'POST', data: { url } } );

export const installBlock = ( { source, hash } ) =>
	apiFetch( {
		path: PATH,
		method: 'POST',
		data: { url: source, hash },
	} ).then( keep );

export const restorePreviousBlock = ( name ) =>
	apiFetch( { path: `${ PATH }/${ name }/previous`, method: 'POST' } ).then(
		keep
	);

export const removeBlock = ( name ) =>
	apiFetch( { path: `${ PATH }/${ name }`, method: 'DELETE' } ).then( () => {
		unregisterBlockVariation( BLOCK_NAME, variationName( name ) );
		setBlocks( blocks.filter( ( block ) => block.name !== name ) );
	} );

// Keyed by hash, so an update loads the new code.
export function loadBlockCode( { name, hash } ) {
	if ( ! codeRequests.has( hash ) ) {
		const request = apiFetch( { path: `${ PATH }/${ name }` } ).then(
			( { code } ) => code
		);
		request.catch( () => codeRequests.delete( hash ) );
		codeRequests.set( hash, request );
	}
	return codeRequests.get( hash );
}
