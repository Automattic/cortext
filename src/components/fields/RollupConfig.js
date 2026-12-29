import { __, sprintf } from '@wordpress/i18n';
import { Button, Notice, SelectControl } from '@wordpress/components';
import { useEntityRecord, useEntityRecords } from '@wordpress/core-data';
import { useEffect, useMemo, useState } from '@wordpress/element';

import { buildFieldListQuery } from '../../collections';
import { titlePropertyLabel } from '../../documents/titleProperty';
import { useCollectionFieldsContext } from '../CollectionFieldsContext';

const ROLLUP_AGGREGATORS = [
	{ value: 'show_original', label: __( 'Show original', 'cortext' ) },
	{ value: 'show_unique', label: __( 'Show unique values', 'cortext' ) },
	{ value: 'count', label: __( 'Count all', 'cortext' ) },
	{ value: 'count_values', label: __( 'Count values', 'cortext' ) },
	{ value: 'count_unique', label: __( 'Count unique values', 'cortext' ) },
	{ value: 'empty', label: __( 'Count empty', 'cortext' ) },
	{ value: 'not_empty', label: __( 'Count not empty', 'cortext' ) },
	{ value: 'percent_empty', label: __( 'Percent empty', 'cortext' ) },
	{ value: 'percent_not_empty', label: __( 'Percent not empty', 'cortext' ) },
];

const ROLLUP_NUMBER_AGGREGATORS = [
	{ value: 'sum', label: __( 'Sum', 'cortext' ) },
	{ value: 'avg', label: __( 'Average', 'cortext' ) },
	{ value: 'median', label: __( 'Median', 'cortext' ) },
	{ value: 'min', label: __( 'Min', 'cortext' ) },
	{ value: 'max', label: __( 'Max', 'cortext' ) },
	{ value: 'range', label: __( 'Range', 'cortext' ) },
];

const ROLLUP_DATE_AGGREGATORS = [
	{ value: 'earliest', label: __( 'Earliest date', 'cortext' ) },
	{ value: 'latest', label: __( 'Latest date', 'cortext' ) },
	{ value: 'date_range', label: __( 'Date range', 'cortext' ) },
];

// What a rollup reading the related documents' titles has instead of a
// target field id.
const TITLE_TARGET = 'title';

const ROLLUP_CHECKBOX_AGGREGATORS = [
	{ value: 'checked', label: __( 'Checked', 'cortext' ) },
	{ value: 'unchecked', label: __( 'Unchecked', 'cortext' ) },
	{ value: 'percent_checked', label: __( 'Percent checked', 'cortext' ) },
	{ value: 'percent_unchecked', label: __( 'Percent unchecked', 'cortext' ) },
];

export function titleOf( record ) {
	return record?.title?.raw || record?.title?.rendered || `#${ record?.id }`;
}

function rollupAggregatorLabel( aggregator ) {
	return (
		[
			...ROLLUP_AGGREGATORS,
			...ROLLUP_NUMBER_AGGREGATORS,
			...ROLLUP_DATE_AGGREGATORS,
			...ROLLUP_CHECKBOX_AGGREGATORS,
		].find( ( option ) => option.value === aggregator )?.label ?? aggregator
	);
}

function rollupAggregatorOptionsForTarget( type ) {
	const options = [ ...ROLLUP_AGGREGATORS ];
	if ( type === 'number' ) {
		options.push( ...ROLLUP_NUMBER_AGGREGATORS );
	}
	if ( type === 'date' || type === 'datetime' ) {
		options.push( ...ROLLUP_DATE_AGGREGATORS );
	}
	if ( type === 'checkbox' ) {
		options.push( ...ROLLUP_CHECKBOX_AGGREGATORS );
	}
	return options;
}

// Picks the relation, target field and calculation for a rollup. Used both
// when adding a rollup and when changing an existing one, so it only reports
// the chosen settings; the caller decides what to save.
export default function RollupConfig( {
	initialRelationFieldId = '',
	initialTargetFieldId = '',
	initialAggregator = 'count',
	isEditing = false,
	fallbackTitle = '',
	isBusy = false,
	errorMessage = '',
	submitLabel = __( 'Create rollup', 'cortext' ),
	backLabel = __( 'Back', 'cortext' ),
	onBack,
	onError,
	onSubmit,
} ) {
	const { fields } = useCollectionFieldsContext();
	const relationFields = fields.filter(
		( field ) => field.cortextType === 'relation'
	);
	// A relation outside this collection (a duplicated collection's rollup
	// still points at the original's) can't be offered, so start unpicked.
	const initialRelationIsHere = relationFields.some(
		( field ) =>
			String( field.recordId ) === String( initialRelationFieldId )
	);
	const [ relationFieldId, setRelationFieldId ] = useState(
		initialRelationIsHere ? String( initialRelationFieldId ) : ''
	);
	const [ aggregator, setAggregator ] = useState( initialAggregator );
	const [ targetFieldId, setTargetFieldId ] = useState(
		initialRelationIsHere && initialTargetFieldId
			? String( initialTargetFieldId )
			: ''
	);

	const selectedRelation = relationFields.find(
		( field ) => String( field.recordId ) === relationFieldId
	);
	const targetCollectionId = selectedRelation?.relatedCollectionId;
	const { record: targetCollection } = useEntityRecord(
		'postType',
		'crtxt_document',
		targetCollectionId ?? 0,
		{ enabled: Boolean( targetCollectionId ) }
	);
	const titleLabel = titlePropertyLabel(
		targetCollection?.meta?.cortext_title_name
	);
	const targetFieldIds = useMemo( () => {
		const raw = targetCollection?.meta?.cortext_fields;
		return Array.isArray( raw )
			? raw.map( ( id ) => Number( id ) ).filter( Boolean )
			: [];
	}, [ targetCollection ] );
	const { records: targetFields } = useEntityRecords(
		'postType',
		'crtxt_field',
		buildFieldListQuery( targetFieldIds ),
		{ enabled: targetFieldIds.length > 0 }
	);
	const selectedTargetField = targetFields?.find(
		( field ) => String( field.id ) === targetFieldId
	);
	// The related documents' titles aren't a field, so they're known without
	// loading one.
	const readsTitle = targetFieldId === TITLE_TARGET;
	const selectedTargetType = readsTitle
		? TITLE_TARGET
		: selectedTargetField?.meta?.type;
	const targetKnown = readsTitle || Boolean( selectedTargetField );

	const targetOptions = useMemo(
		() => [
			{ value: '', label: __( 'Choose property…', 'cortext' ) },
			{ value: TITLE_TARGET, label: titleLabel },
			...( targetFields ?? [] )
				.filter(
					( field ) =>
						! [ 'rollup', 'files', 'person' ].includes(
							field.meta?.type
						)
				)
				.map( ( field ) => ( {
					value: String( field.id ),
					label: titleOf( field ),
				} ) ),
		],
		[ targetFields, titleLabel ]
	);
	const aggregatorOptions = useMemo( () => {
		const options = rollupAggregatorOptionsForTarget( selectedTargetType );
		// While the target loads, keep a saved number or date calculation in
		// the list so the select shows it instead of the first option.
		if (
			! targetKnown &&
			! options.some( ( option ) => option.value === aggregator )
		) {
			options.push( {
				value: aggregator,
				label: rollupAggregatorLabel( aggregator ),
			} );
		}
		return options;
	}, [ aggregator, selectedTargetType, targetKnown ] );
	const targetRequired = aggregator !== 'count';
	// Until the target loads, the calculation may be one it no longer allows,
	// which the effect below replaces.
	const targetLoading =
		targetRequired && Boolean( targetFieldId ) && ! targetKnown;
	const relationOptions = [
		{ value: '', label: __( 'Choose relation…', 'cortext' ) },
		...relationFields.map( ( field ) => ( {
			value: String( field.recordId ),
			label: field.label,
		} ) ),
	];
	const defaultRollupTitle = useMemo( () => {
		const collectionLabel = targetCollection
			? titleOf( targetCollection )
			: selectedRelation?.label;
		if ( ! collectionLabel ) {
			return fallbackTitle;
		}
		const aggregatorLabel = rollupAggregatorLabel( aggregator );
		if ( targetKnown ) {
			return sprintf(
				/* translators: 1: collection title, 2: property title, 3: rollup aggregation label */
				__( '%1$s / %2$s (%3$s)', 'cortext' ),
				collectionLabel,
				readsTitle ? titleLabel : titleOf( selectedTargetField ),
				aggregatorLabel
			);
		}
		return sprintf(
			/* translators: 1: collection title, 2: rollup aggregation label */
			__( '%1$s (%2$s)', 'cortext' ),
			collectionLabel,
			aggregatorLabel
		);
	}, [
		aggregator,
		fallbackTitle,
		readsTitle,
		selectedRelation,
		selectedTargetField,
		targetCollection,
		targetKnown,
		titleLabel,
	] );

	useEffect( () => {
		if ( relationFields.length === 1 && ! relationFieldId ) {
			setRelationFieldId( String( relationFields[ 0 ].recordId ) );
		}
	}, [ relationFields, relationFieldId ] );

	// When adding a rollup, a single compatible target is the obvious pick. An
	// existing rollup keeps what it saved, including a count with no target.
	useEffect( () => {
		if ( isEditing || targetFieldId ) {
			return;
		}
		// The titles are always there, so they don't count as the only pick.
		const compatibleTargets = targetOptions.slice( 2 );
		if ( compatibleTargets.length === 1 ) {
			setTargetFieldId( compatibleTargets[ 0 ].value );
			setAggregator( 'show_original' );
		}
	}, [ isEditing, targetFieldId, targetOptions ] );

	// Until the target field loads, only the generic calculations are known, so
	// a saved number or date calculation would look invalid and get replaced.
	useEffect( () => {
		if ( ! targetKnown ) {
			return;
		}
		if (
			! aggregatorOptions.some(
				( option ) => option.value === aggregator
			)
		) {
			setAggregator( 'show_original' );
		}
	}, [ aggregator, aggregatorOptions, targetKnown ] );

	const submit = async () => {
		if (
			! relationFieldId ||
			( targetRequired && ! targetFieldId ) ||
			targetLoading ||
			isBusy
		) {
			return;
		}
		try {
			await onSubmit( {
				relationFieldId: Number( relationFieldId ),
				targetFieldId: readsTitle
					? TITLE_TARGET
					: Number( targetFieldId ) || null,
				aggregator,
				defaultTitle: defaultRollupTitle,
			} );
		} catch ( apiError ) {
			onError?.(
				apiError?.message ||
					__( "Couldn't save the rollup.", 'cortext' )
			);
		}
	};

	return (
		<div className="cortext-add-field-popover__config">
			{ errorMessage ? (
				<Notice status="error" isDismissible={ false }>
					{ errorMessage }
				</Notice>
			) : null }
			{ relationFields.length === 0 ? (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'Create a relation before adding a rollup.',
						'cortext'
					) }
				</Notice>
			) : null }
			<SelectControl
				label={ __( 'Relation', 'cortext' ) }
				value={ relationFieldId }
				options={ relationOptions }
				onChange={ ( next ) => {
					setRelationFieldId( next );
					setTargetFieldId( '' );
					setAggregator( 'count' );
				} }
				disabled={ isBusy || relationFields.length === 0 }
				__nextHasNoMarginBottom
			/>
			<SelectControl
				label={ __( 'Target property', 'cortext' ) }
				value={ targetFieldId }
				options={ targetOptions }
				onChange={ ( next ) => {
					setTargetFieldId( next );
					setAggregator( 'show_original' );
				} }
				disabled={
					isBusy || ! relationFieldId || targetOptions.length <= 1
				}
				__nextHasNoMarginBottom
			/>
			<SelectControl
				label={ __( 'Calculate', 'cortext' ) }
				value={ aggregator }
				options={ aggregatorOptions }
				onChange={ setAggregator }
				disabled={ isBusy || ! relationFieldId }
				__nextHasNoMarginBottom
			/>
			<div className="cortext-add-field-popover__actions">
				<Button
					variant="tertiary"
					onClick={ onBack }
					disabled={ isBusy }
				>
					{ backLabel }
				</Button>
				<Button
					variant="primary"
					onClick={ submit }
					isBusy={ isBusy }
					disabled={
						isBusy ||
						! relationFieldId ||
						( targetRequired && ! targetFieldId ) ||
						targetLoading
					}
				>
					{ submitLabel }
				</Button>
			</div>
		</div>
	);
}
