<?php
/**
 * What importing some Notion collections would leave out of their
 * properties, worked out without writing anything.
 *
 * It follows the import's `start` and `properties` phases with the same
 * decisions `Importer` makes, against the fields each collection would
 * have instead of saved ones: properties Cortext has no type for,
 * relations whose collection isn't there to link to, formulas Cortext
 * can't run, and rollups it can't calculate. What only saving can tell,
 * like a save that fails, isn't foreseen.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldTypeRegistry;
use Cortext\Formula\Compiler;
use Cortext\Formula\FormulaError;
use Cortext\Import\Report;
use Cortext\PostType\Field;
use Cortext\Rest\FieldsController;
use WP_Error;

final class Preview {

	/**
	 * Each collection's fields as the import would leave them, keyed by data
	 * source id, then decoded property id, in `Importer::build_field_map()`'s
	 * shape. A field the import would create has a negative id and says
	 * which collection a relation links to (`related_ds` for one in the
	 * import, `related_collection` for one imported before).
	 *
	 * @var array<string,array<string,array>>
	 */
	private array $fields = array();

	/**
	 * Relation sides the import would add to collections earlier imports
	 * made, outside these, keyed by collection id, then decoded property
	 * id, so a rollup that reads one finds it.
	 *
	 * @var array<int,array<string,array>>
	 */
	private array $outside = array();

	/**
	 * The same fields as formulas read them, keyed by data source id, then
	 * field id, in `Compiler::field_entry()`'s shape.
	 *
	 * @var array<string,array<int,array>>
	 */
	private array $formula_fields = array();

	/**
	 * Id for the next field the import would create.
	 *
	 * @var int
	 */
	private int $next_id = -1;

	/**
	 * Previews with the importer whose decisions it follows.
	 *
	 * @param Importer $importer Importer.
	 */
	public function __construct( private Importer $importer ) {}

	/**
	 * Works out what the collections' properties would leave out. Properties
	 * Cortext has no type for go straight into the report, keyed by data
	 * source id; the rest come back as the notes the import's properties
	 * phase gives.
	 *
	 * @param array<string,array{collection_id:int,schema:array}> $sources  Collections
	 *        to import and their Notion schemas, keyed by data source id, with
	 *        the collection an earlier import made, or 0.
	 * @param array<string,int>                                   $linkable Collections
	 *        earlier imports made of data sources outside these, that can take
	 *        links.
	 * @param array<string,array>                                 $samples  Some rows of
	 *        each data source with formulas or rollups.
	 * @param Report                                              $report   Collects the
	 *        properties Cortext has no type for.
	 * @param string[]                                            $context  Data sources in
	 *        `$sources` that an earlier import brings in first. They count as
	 *        there for the others' relations and rollups, but what they leave
	 *        out isn't reported: that's their own import's.
	 * @return array<string,array[]> Notes keyed by data source id.
	 */
	public function properties( array $sources, array $linkable, array $samples, Report $report, array $context = array() ): array {
		$compiler = new Compiler();
		foreach ( $sources as $data_source_id => $source ) {
			$collection_id                           = (int) $source['collection_id'];
			$this->fields[ $data_source_id ]         = $this->importer->build_field_map( $collection_id );
			$this->formula_fields[ $data_source_id ] = $collection_id > 0 ? $compiler->collection_field_map( $collection_id ) : array();
			foreach ( (array) ( $source['schema']['properties'] ?? array() ) as $name => $prop ) {
				if ( ! is_array( $prop ) || isset( $this->fields[ $data_source_id ][ Importer::decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] ) ) {
					continue;
				}
				if ( Importer::is_unsupported_property( $prop ) ) {
					if ( ! in_array( (string) $data_source_id, $context, true ) ) {
						$report->add( Report::UNSUPPORTED_PROPERTY, (string) ( $prop['type'] ?? '' ), (string) $data_source_id, 1, (string) $name );
					}
					continue;
				}
				$type = Importer::cortext_type_for( (string) ( $prop['type'] ?? '' ) );
				if ( null !== $type ) {
					$this->add_field( (string) $data_source_id, $prop, (string) $name, $type );
				}
			}
		}

		// In the order the properties phase creates them.
		$notes = $this->relations( $sources, $linkable );
		$notes = array_merge_recursive( $notes, $this->rollups( $sources, $samples, false ) );
		$notes = array_merge_recursive( $notes, $this->formulas( $sources, $samples ) );
		$notes = array_merge_recursive( $notes, $this->rollups( $sources, $samples, true ) );
		return array_diff_key( $notes, array_flip( $context ) );
	}

	/**
	 * Relations, as `Importer::create_relations()` would pair them.
	 *
	 * @param array $sources  Collections to import.
	 * @param array $linkable Collections outside them that can take links.
	 * @return array<string,array[]> Notes keyed by data source id.
	 */
	private function relations( array $sources, array $linkable ): array {
		$plan = $this->importer->plan_relations( $sources, $linkable );
		foreach ( $plan['pairs'] as $pair ) {
			$this->add_field(
				$pair['data_source_id'],
				$pair['prop'],
				$pair['name'],
				'relation',
				$pair['in_job'] ? array( 'related_ds' => $pair['target'] ) : array( 'related_collection' => $pair['collection_id'] )
			);
			if ( null === $pair['reverse'] ) {
				continue;
			}
			if ( $pair['in_job'] ) {
				$this->add_field(
					$pair['target'],
					array( 'id' => $pair['reverse']['id'] ),
					$pair['reverse']['name'],
					'relation',
					array( 'related_ds' => $pair['data_source_id'] )
				);
			} else {
				$this->outside[ $pair['collection_id'] ][ $pair['reverse']['id'] ] = array(
					'id'   => $this->next_id--,
					'type' => 'relation',
				);
			}
		}
		return $plan['notes'];
	}

	/**
	 * Formulas, compiled the way `Importer::create_formulas()` would, against
	 * the fields each collection would have by then.
	 *
	 * @param array $sources Collections to import.
	 * @param array $samples Some rows of each data source with formulas.
	 * @return array<string,array[]> Notes keyed by data source id.
	 */
	private function formulas( array $sources, array $samples ): array {
		$notes    = array_fill_keys( array_keys( $sources ), array() );
		$compiler = new Compiler();
		foreach ( $sources as $data_source_id => $source ) {
			$data_source_id = (string) $data_source_id;
			Importer::settle_formulas(
				Importer::pending_formulas( $source['schema'], $this->fields[ $data_source_id ] ),
				function ( string $name, array $formula ) use ( $compiler, $data_source_id ) {
					// The endpoint attaches the formula before compiling it,
					// so it can see itself.
					$self_id            = $this->next_id;
					$fields             = $this->formula_fields[ $data_source_id ];
					$fields[ $self_id ] = Compiler::field_entry( $self_id, Importer::property_title( $name ), 'formula', 'text' );
					try {
						$compiled = $compiler->compile_with_fields( Field::sanitize_formula_expression( $formula['expression'] ), $fields, $self_id );
					} catch ( FormulaError $error ) {
						return new WP_Error( $error->formula_code(), $error->getMessage() );
					}
					$this->add_field( $data_source_id, $formula['prop'], $name, 'formula', array(), $compiled['result_type'], $compiled['volatile'] );
					return true;
				},
				function ( array $giving_up ) use ( $samples, $data_source_id, &$notes ): ?WP_Error {
					foreach ( $giving_up as $name => $formula ) {
						$type = Importer::values_type( $formula['prop'], $samples[ $data_source_id ] ?? array() );
						$this->add_field( $data_source_id, $formula['prop'], (string) $name, $type );
						$notes[ $data_source_id ][] = Importer::static_formula_note( (string) $name, $formula );
					}
					return null;
				}
			);
		}
		return $notes;
	}

	/**
	 * Rollups, as `Importer::create_rollups()` would create them, or as the
	 * values Notion calculated.
	 *
	 * @param array $sources Collections to import.
	 * @param array $samples Some rows of each data source with rollups.
	 * @param bool  $formulas_in   Whether the formulas are in.
	 * @return array<string,array[]> Notes keyed by data source id.
	 */
	private function rollups( array $sources, array $samples, bool $formulas_in ): array {
		$notes   = array_fill_keys( array_keys( $sources ), array() );
		$fields  = $this->fields;
		$saved   = $this->importer->related_fields( $sources, $fields );
		$related = function ( array $relation ) use ( $fields, $saved ): array {
			if ( isset( $relation['related_ds'] ) ) {
				return $fields[ $relation['related_ds'] ] ?? array();
			}
			// A collection outside these, or one in them imported before,
			// plus the sides of relations the import would add to it.
			$collection_id = (int) ( $relation['related_collection'] ?? get_post_meta( (int) $relation['id'], 'related_collection_id', true ) );
			$map           = isset( $relation['related_collection'] ) ? $this->importer->build_field_map( $collection_id ) : $saved( $relation );
			return $map + ( $this->outside[ $collection_id ] ?? array() );
		};

		foreach ( $sources as $data_source_id => $source ) {
			foreach ( (array) ( $source['schema']['properties'] ?? array() ) as $name => $prop ) {
				if ( ! is_array( $prop ) || 'rollup' !== ( $prop['type'] ?? '' ) || isset( $fields[ $data_source_id ][ Importer::decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] ) ) {
					continue;
				}
				if ( ! $formulas_in && Importer::reads_formula_to_come( $sources, $fields, (array) $source['schema'], $prop ) ) {
					continue;
				}
				$plan = Importer::rollup_plan( $fields[ $data_source_id ], $prop, $related );
				if ( ! isset( $plan['reason'] ) && null !== $plan['target'] && null !== FieldsController::rollup_target_error( $plan['aggregator'], (string) $plan['target']['type'] ) ) {
					$plan = Importer::rollup_note( 'rollup_target_type', $prop );
				}
				if ( ! isset( $plan['reason'] ) ) {
					// Formulas can read the value it gives.
					$this->add_field( (string) $data_source_id, $prop, (string) $name, 'rollup', array(), Compiler::rollup_result_type( $plan['aggregator'], (string) ( $plan['target']['type'] ?? '' ) ) );
					continue;
				}
				$this->add_field( (string) $data_source_id, $prop, (string) $name, Importer::values_type( $prop, $samples[ $data_source_id ] ?? array() ) );
				$notes[ $data_source_id ][] = array(
					'property' => (string) $name,
					'type'     => 'rollup',
				) + $plan;
			}
		}
		return $notes;
	}

	/**
	 * Records a field the import would create.
	 *
	 * @param string $data_source_id Collection's data source.
	 * @param array  $prop           Notion property, for its id.
	 * @param string $name           Property name.
	 * @param string $type           Cortext field type.
	 * @param array  $related        Which collection a relation links to.
	 * @param string $result_type    What a formula returns.
	 * @param bool   $volatile       Whether a formula changes with time.
	 */
	private function add_field( string $data_source_id, array $prop, string $name, string $type, array $related = array(), string $result_type = '', bool $volatile = false ): void {
		$id = $this->next_id--;

		$this->fields[ $data_source_id ][ Importer::decode_property_id( (string) ( $prop['id'] ?? '' ) ) ] = array(
			'id'   => $id,
			'type' => $type,
		) + $related;

		// A formula can read the documents a relation links to, in a
		// collection of this import or one that exists already.
		$related_ds         = (string) ( $related['related_ds'] ?? '' );
		$related_collection = (int) ( $related['related_collection'] ?? 0 );
		$related_key        = '' !== $related_ds ? 'ds:' . $related_ds : ( $related_collection > 0 ? (string) $related_collection : '' );
		$related_fields     = '' !== $related_ds
			? fn(): array => $this->formula_fields[ $related_ds ] ?? array()
			: ( $related_collection > 0 ? static fn(): array => ( new Compiler() )->collection_field_map( $related_collection ) : null );

		$this->formula_fields[ $data_source_id ][ $id ] = Compiler::field_entry(
			$id,
			Importer::property_title( $name ),
			$type,
			'' !== $result_type ? $result_type : FieldTypeRegistry::effective_type_for_field( $id, $type ),
			$volatile,
			$related_key,
			$related_fields
		);
	}
}
