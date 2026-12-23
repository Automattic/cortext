import apiFetch from '@wordpress/api-fetch';
import { Modal, Notice, Spinner } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Icon, globe, lock } from '@wordpress/icons';

import { hiddenCount, personTags } from './documentVisibility';
import './DocumentVisibilityModal.scss';

/**
 * Explains, read-only, who can see and change a document with the site's
 * current permissions.
 *
 * @param {Object}   props
 * @param {number}   props.postId  Document ID.
 * @param {Function} props.onClose Closes the modal.
 */
export default function DocumentVisibilityModal( { postId, onClose } ) {
	const [ state, setState ] = useState( { status: 'loading' } );

	useEffect( () => {
		let isCurrent = true;
		apiFetch( { path: `/cortext/v1/documents/${ postId }/visibility` } )
			.then( ( data ) => {
				if ( isCurrent ) {
					setState( { status: 'ready', data } );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setState( { status: 'error' } );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ postId ] );

	return (
		<Modal
			className="cortext-visibility"
			title={ __( 'Who can see this document?', 'cortext' ) }
			onRequestClose={ onClose }
			size="medium"
		>
			{ state.status === 'loading' && <Spinner /> }
			{ state.status === 'error' && (
				<Notice status="error" isDismissible={ false }>
					{ __(
						"Couldn't load who can see this document.",
						'cortext'
					) }
				</Notice>
			) }
			{ state.status === 'ready' && (
				<VisibilityDetails data={ state.data } />
			) }
		</Modal>
	);
}

function VisibilityDetails( { data } ) {
	const publicIn = data.publicIn ?? [];
	const isInPublic = publicIn.length > 0;
	let summary = __(
		"It isn't published, so only these people can open and edit it:",
		'cortext'
	);
	if ( data.isPublic ) {
		summary = __(
			"It's published, so anyone on the web can see it. In Cortext, these people can open and edit it:",
			'cortext'
		);
	} else if ( isInPublic ) {
		summary = sprintf(
			/* translators: %s: names of public collections, separated by commas */
			__(
				'Visitors see its title and properties in %s. Only these people can open and edit it:',
				'cortext'
			),
			publicIn.map( ( { title } ) => title ).join( ', ' )
		);
	}
	return (
		<>
			<p className="cortext-visibility__summary">
				<Icon icon={ data.isPublic || isInPublic ? globe : lock } />
				<span>{ summary }</span>
			</p>
			{ data.groups.map( ( group ) => (
				<section
					className="cortext-visibility__group"
					key={ group.role }
				>
					<h3 className="cortext-visibility__role">
						{ sprintf(
							/* translators: 1: role name, 2: number of people */
							__( '%1$s (%2$d)', 'cortext' ),
							group.label,
							group.total
						) }
					</h3>
					<ul className="cortext-visibility__people">
						{ group.users.map( ( person ) => (
							<li
								className="cortext-visibility__person"
								key={ person.id }
							>
								<span className="cortext-visibility__name">
									{ person.name }
								</span>
								{ personTags( person ).length > 0 && (
									<span className="cortext-visibility__tags">
										{ personTags( person ).join( ' · ' ) }
									</span>
								) }
							</li>
						) ) }
					</ul>
					{ hiddenCount( group ) > 0 && (
						<p className="cortext-visibility__more">
							{ sprintf(
								/* translators: %d: number of people not listed */
								_n(
									'And %d more.',
									'And %d more.',
									hiddenCount( group ),
									'cortext'
								),
								hiddenCount( group )
							) }
						</p>
					) }
				</section>
			) ) }
			{ data.truncated && (
				<p className="cortext-visibility__note">
					{ __(
						'This site has a lot of people, so the list only covers some of them.',
						'cortext'
					) }
				</p>
			) }
			<p className="cortext-visibility__note">
				{ __(
					"Access comes from each person's role on this site.",
					'cortext'
				) }
			</p>
		</>
	);
}
