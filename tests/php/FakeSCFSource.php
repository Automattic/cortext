<?php
/**
 * SCF as fixtures, for tests that run without SCF loaded.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\SCF\Source;

final class FakeSCFSource extends Source {

	/**
	 * Fields by post type, as `acf_get_fields()` returns them.
	 *
	 * @var array<string,array[]>
	 */
	public array $fields = array();

	/**
	 * Raw values by post ID, then field name.
	 *
	 * @var array<int,array<string,mixed>>
	 */
	public array $values = array();

	/**
	 * Taxonomy labels by post type, then taxonomy.
	 *
	 * @var array<string,array<string,string>>
	 */
	public array $taxonomies = array();

	/**
	 * Term names by taxonomy.
	 *
	 * @var array<string,string[]>
	 */
	public array $terms = array();

	/**
	 * Term names by post ID, then taxonomy.
	 *
	 * @var array<int,array<string,string[]>>
	 */
	public array $post_terms = array();

	/**
	 * Term names by term ID.
	 *
	 * @var array<int,string>
	 */
	public array $term_names = array();

	public function is_active(): bool {
		return true;
	}

	public function fields( string $post_type ): array {
		return $this->fields[ $post_type ] ?? array();
	}

	public function value( string $name, int $post_id ): mixed {
		return $this->values[ $post_id ][ $name ] ?? null;
	}

	public function taxonomies( string $post_type ): array {
		return $this->taxonomies[ $post_type ] ?? array();
	}

	public function terms( string $taxonomy ): array {
		return $this->terms[ $taxonomy ] ?? array();
	}

	public function post_terms( int $post_id, string $taxonomy ): array {
		return $this->post_terms[ $post_id ][ $taxonomy ] ?? array();
	}

	public function term_names( array $term_ids ): array {
		return array_values( array_intersect_key( $this->term_names, array_flip( $term_ids ) ) );
	}
}
