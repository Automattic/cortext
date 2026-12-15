<?php
/**
 * Turns a Notion formula expression into a Cortext one.
 *
 * Both languages read properties with `prop("Name")` and share the basic
 * operators and several functions, so a formula translates by pointing its
 * title references at Cortext's `Title`, and its created and edited time
 * references at Cortext's `Created` and `Last edited`, which hold Notion's
 * dates after an import. Expressions that would compile in Cortext but mean
 * something else aren't translated: references to Notion's Created by and
 * Last edited by, which come in as Person properties formulas don't read,
 * and properties named like a Cortext built-in.
 * Whether the rest means the same is up to Cortext's compiler; an
 * expression it rejects, for example one that reads a rollup listing
 * several values, comes in as the values Notion calculated instead.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Formula\Compiler;

final class FormulaTranslator {

	/**
	 * Notion property types a Cortext formula can't read: they come in as
	 * Person properties, which formulas don't read.
	 */
	private const UNKEPT_TYPES = array( 'created_by', 'last_edited_by' );

	/**
	 * Cortext's built-in that holds each Notion date type, since an import
	 * keeps Notion's created and edited dates on the document.
	 */
	private const BUILT_IN_DATES = array(
		'created_time'     => 'Created',
		'last_edited_time' => 'Last edited',
	);

	/**
	 * Notion's title property name.
	 *
	 * @var string
	 */
	private string $title = '';

	/**
	 * Names a translated formula can't read.
	 *
	 * @var string[]
	 */
	private array $unreadable = array();

	/**
	 * The built-in each created or edited time property reads, by name.
	 *
	 * @var array<string,string>
	 */
	private array $dates = array();

	/**
	 * Reads which properties of the data source a formula can read, and
	 * under which name.
	 *
	 * @param array $schema Notion data source the formulas belong to.
	 */
	public function __construct( array $schema ) {
		foreach ( (array) ( $schema['properties'] ?? array() ) as $name => $prop ) {
			$type = is_array( $prop ) ? (string) ( $prop['type'] ?? '' ) : '';
			if ( 'title' === $type ) {
				$this->title = (string) $name;
			} elseif ( isset( self::BUILT_IN_DATES[ $type ] ) ) {
				$this->dates[ (string) $name ] = self::BUILT_IN_DATES[ $type ];
			} elseif ( in_array( $type, self::UNKEPT_TYPES, true ) || Compiler::is_system_prop( (string) $name ) ) {
				$this->unreadable[] = (string) $name;
			}
		}
	}

	/**
	 * The expression with its title and created and edited time references
	 * pointing at Cortext's built-ins, or null when it shouldn't be
	 * translated.
	 *
	 * @param string $expression Notion formula expression.
	 */
	public function translate( string $expression ): ?string {
		$translatable = true;
		$translated   = (string) preg_replace_callback(
			'/(\.\s*)?\bprop\(\s*"((?:[^"\\\\]|\\\\.)*)"\s*\)/',
			function ( array $matches ) use ( &$translatable ): string {
				$name = str_replace( array( '\\"', '\\\\' ), array( '"', '\\' ), $matches[2] );
				// `current.prop("Name")` reads a linked document, whose
				// properties aren't this data source's. One named like a
				// built-in comes in renamed, so the name would read the built-in.
				if ( '' !== $matches[1] ) {
					if ( Compiler::is_system_prop( $name ) ) {
						$translatable = false;
					}
					return $matches[0];
				}
				if ( in_array( $name, $this->unreadable, true ) ) {
					$translatable = false;
				}
				if ( $name === $this->title ) {
					return 'prop("Title")';
				}
				return isset( $this->dates[ $name ] ) ? 'prop("' . $this->dates[ $name ] . '")' : $matches[0];
			},
			$expression
		);

		return $translatable ? $translated : null;
	}
}
