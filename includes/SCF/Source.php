<?php
/**
 * What an SCF import reads from: Secure Custom Fields (or ACF, which
 * stores the same way) and the taxonomies of the site.
 *
 * Every call into SCF goes through here, so the importer runs the same
 * against fixtures when SCF isn't loaded.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\SCF;

defined( 'ABSPATH' ) || exit;

use WP_Term;

class Source {

	/**
	 * Whether SCF or ACF is active.
	 */
	public function is_active(): bool {
		return function_exists( 'acf_get_field_groups' );
	}

	/**
	 * The fields of every field group shown on a post type, group by
	 * group, as SCF defines them.
	 *
	 * @param string $post_type Post type.
	 * @return array[]
	 */
	public function fields( string $post_type ): array {
		$fields = array();
		foreach ( acf_get_field_groups( array( 'post_type' => $post_type ) ) as $group ) {
			foreach ( (array) acf_get_fields( $group ) as $field ) {
				if ( is_array( $field ) ) {
					$fields[] = $field;
				}
			}
		}
		return $fields;
	}

	/**
	 * A post's value of a field as SCF stores it, unformatted.
	 *
	 * @param string $name    Field name.
	 * @param int    $post_id Post ID.
	 * @return mixed
	 */
	public function value( string $name, int $post_id ): mixed {
		return get_field( $name, $post_id, false );
	}

	/**
	 * Taxonomies of a post type that people manage, by name, with their
	 * labels.
	 *
	 * @param string $post_type Post type.
	 * @return array<string,string>
	 */
	public function taxonomies( string $post_type ): array {
		$taxonomies = array();
		foreach ( get_object_taxonomies( $post_type, 'objects' ) as $taxonomy ) {
			if ( $taxonomy->show_ui && 'post_format' !== $taxonomy->name ) {
				$taxonomies[ $taxonomy->name ] = (string) $taxonomy->label;
			}
		}
		return $taxonomies;
	}

	/**
	 * Names of every term of a taxonomy.
	 *
	 * @param string $taxonomy Taxonomy.
	 * @return string[]
	 */
	public function terms( string $taxonomy ): array {
		$terms = get_terms(
			array(
				'taxonomy'   => $taxonomy,
				'hide_empty' => false,
				'fields'     => 'names',
			)
		);
		return is_array( $terms ) ? array_values( array_map( 'strval', $terms ) ) : array();
	}

	/**
	 * Names of a post's terms in a taxonomy.
	 *
	 * @param int    $post_id  Post ID.
	 * @param string $taxonomy Taxonomy.
	 * @return string[]
	 */
	public function post_terms( int $post_id, string $taxonomy ): array {
		// Reads the term cache the import primes for each batch.
		$terms = get_the_terms( $post_id, $taxonomy );
		return is_array( $terms ) ? array_values( wp_list_pluck( $terms, 'name' ) ) : array();
	}

	/**
	 * Names of terms by ID, for a taxonomy field.
	 *
	 * @param int[] $term_ids Term IDs.
	 * @return string[]
	 */
	public function term_names( array $term_ids ): array {
		$names = array();
		foreach ( $term_ids as $term_id ) {
			$term = get_term( (int) $term_id );
			if ( $term instanceof WP_Term ) {
				$names[] = $term->name;
			}
		}
		return $names;
	}
}
