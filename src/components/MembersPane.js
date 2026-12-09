import apiFetch from '@wordpress/api-fetch';
import {
	ComboboxControl,
	Notice,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { DataViews, filterSortAndPaginate } from '@wordpress/dataviews/wp';
import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { trash } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';
import { addQueryArgs } from '@wordpress/url';

import './MembersPane.scss';

const DEFAULT_LAYOUTS = { table: { layout: { density: 'compact' } } };

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	search: '',
	fields: [ 'name', 'email', 'role' ],
	sort: { field: 'name', direction: 'asc' },
	filters: [],
	layout: { density: 'compact' },
};

function membersFields() {
	return [
		{
			id: 'name',
			label: __( 'Name', 'cortext' ),
			enableHiding: false,
			enableGlobalSearch: true,
			getValue: ( { item } ) => item.name,
			render: ( { item } ) => (
				<span className="cortext-members-pane__person">
					<span>{ item.name }</span>
					{ item.isCurrentUser && (
						<Text variant="muted">{ __( 'You', 'cortext' ) }</Text>
					) }
				</span>
			),
		},
		{
			id: 'email',
			label: __( 'Email', 'cortext' ),
			enableGlobalSearch: true,
			getValue: ( { item } ) => item.email,
		},
		{
			id: 'role',
			label: __( 'Role on this site', 'cortext' ),
			getValue: ( { item } ) => item.role,
		},
	];
}

/**
 * Who can open Cortext, for administrators: add people who already use this
 * site, or remove them.
 *
 * @param {Object}  props
 * @param {boolean} props.isActive Whether the pane is showing. It stays
 *                                 mounted on every route, so it only asks the
 *                                 server while it shows.
 */
export default function MembersPane( { isActive } ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const [ result, setResult ] = useState( null );
	const [ hasError, setHasError ] = useState( false );
	// Bumped after adding or removing someone, so the people who can be
	// added are fetched again.
	const [ changes, setChanges ] = useState( 0 );
	const [ search, setSearch ] = useState( '' );
	const [ candidates, setCandidates ] = useState( [] );
	const [ isSearching, setIsSearching ] = useState( false );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );

	// Shows a change right away from the response instead of waiting for the
	// list to load again.
	const updateMembers = useCallback( ( update ) => {
		setResult( ( current ) =>
			current
				? { ...current, members: update( current.members ) }
				: current
		);
		setChanges( ( n ) => n + 1 );
	}, [] );

	useEffect( () => {
		if ( ! isActive ) {
			return;
		}
		let isCurrent = true;
		apiFetch( { path: '/cortext/v1/members' } )
			.then( ( data ) => {
				if ( isCurrent ) {
					setResult( data );
					setHasError( false );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setHasError( true );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ isActive ] );

	useEffect( () => {
		if ( ! isActive ) {
			return;
		}
		let isCurrent = true;
		setIsSearching( true );
		apiFetch( {
			path: addQueryArgs( '/cortext/v1/members/candidates', {
				search: search || undefined,
			} ),
		} )
			.then( ( data ) => {
				if ( isCurrent ) {
					setCandidates( data.users );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setCandidates( [] );
				}
			} )
			.finally( () => {
				if ( isCurrent ) {
					setIsSearching( false );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ isActive, search, changes ] );

	const addMember = useCallback(
		( value ) => {
			const candidate = candidates.find(
				( user ) => String( user.id ) === value
			);
			if ( ! candidate ) {
				return;
			}
			return apiFetch( {
				path: '/cortext/v1/members',
				method: 'POST',
				data: { user_id: candidate.id },
			} )
				.then( ( member ) => {
					updateMembers( ( members ) => [
						...members.filter( ( { id } ) => id !== member.id ),
						member,
					] );
					createSuccessNotice(
						sprintf(
							/* translators: %s: person's name */
							__( '%s can open Cortext now.', 'cortext' ),
							candidate.name
						),
						{ type: 'snackbar', id: 'cortext-member-added' }
					);
				} )
				.catch( ( error ) =>
					createErrorNotice(
						error?.message || __( "Couldn't add them.", 'cortext' ),
						{ type: 'snackbar', id: 'cortext-member-error' }
					)
				);
		},
		[ candidates, createErrorNotice, createSuccessNotice, updateMembers ]
	);

	const actions = useMemo(
		() => [
			{
				id: 'remove',
				label: __( 'Remove from Cortext', 'cortext' ),
				icon: trash,
				isDestructive: true,
				isEligible: ( item ) => ! item.isAdmin,
				callback: ( [ item ] ) =>
					apiFetch( {
						path: `/cortext/v1/members/${ item.id }`,
						method: 'DELETE',
					} )
						.then( () => {
							createSuccessNotice(
								sprintf(
									/* translators: %s: person's name */
									__(
										"%s can't open Cortext anymore.",
										'cortext'
									),
									item.name
								),
								{
									type: 'snackbar',
									id: 'cortext-member-removed',
								}
							);
							updateMembers( ( members ) =>
								members.filter( ( { id } ) => id !== item.id )
							);
						} )
						.catch( ( error ) =>
							createErrorNotice(
								error?.message ||
									__( "Couldn't remove them.", 'cortext' ),
								{ type: 'snackbar', id: 'cortext-member-error' }
							)
						),
			},
		],
		[ createErrorNotice, createSuccessNotice, updateMembers ]
	);

	const fields = useMemo( membersFields, [] );
	const { data, paginationInfo } = useMemo(
		() => filterSortAndPaginate( result?.members ?? [], view, fields ),
		[ result, view, fields ]
	);

	const candidateOptions = useMemo(
		() =>
			candidates.map( ( user ) => ( {
				value: String( user.id ),
				label: user.name,
				// Shown under the name so people with the same name differ.
				description: user.role,
			} ) ),
		[ candidates ]
	);

	return (
		<VStack
			className="cortext-members-pane"
			spacing={ 5 }
			justify="flex-start"
		>
			<VStack spacing={ 1 }>
				<Heading level={ 2 }>{ __( 'Members', 'cortext' ) }</Heading>
				<Text
					className="cortext-members-pane__description"
					variant="muted"
				>
					{ __(
						'People who can open Cortext. Administrators are always members. To add someone new, add them as a user of this site first.',
						'cortext'
					) }
				</Text>
			</VStack>
			<div className="cortext-members-pane__add">
				<ComboboxControl
					label={ __( 'Add a member', 'cortext' ) }
					placeholder={ __(
						'Search people on this site…',
						'cortext'
					) }
					value={ null }
					options={ candidateOptions }
					onChange={ addMember }
					onFilterValueChange={ setSearch }
					isLoading={ isSearching }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
			</div>
			{ hasError && (
				<Notice status="error" isDismissible={ false }>
					{ __( "Couldn't load the members.", 'cortext' ) }
				</Notice>
			) }
			{ result?.truncated && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'This site has a lot of members, so the list only covers some of them.',
						'cortext'
					) }
				</Notice>
			) }
			{ result === null && ! hasError ? (
				<Spinner />
			) : (
				<DataViews
					data={ data }
					fields={ fields }
					actions={ actions }
					view={ view }
					onChangeView={ setView }
					paginationInfo={ paginationInfo }
					defaultLayouts={ DEFAULT_LAYOUTS }
					getItemId={ ( item ) => String( item.id ) }
				/>
			) }
		</VStack>
	);
}
