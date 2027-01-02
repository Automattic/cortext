<?php
/**
 * Imports the Markdown files of an upload, once.
 *
 * It runs a few seconds at a time and saves where it is after every
 * document and every file, so a request that dies, a retry or a closed tab
 * goes on from there:
 *
 * - `match` finds what an earlier import of the same files brought in.
 * - `create` makes every document, private and empty, so links have
 *   somewhere to point.
 * - `properties` makes the collection for the files' front matter, if
 *   whoever imports wants it.
 * - `write` copies the files each document uses, then saves its text and
 *   properties.
 * - `members` puts documents in the collections that list them.
 *
 * Each document carries where it came from from the moment it exists, and a
 * mark until it's whole. What takes a request down with it twice is left
 * out and reported, so one file can't stop the rest. Edits made in Cortext
 * are never overwritten.
 *
 * A document whose front matter was left out says so, and importing its
 * file again can add it then. What came in with its front matter keeps it,
 * whatever a later import says.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\Editor\RevisionThrottle;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Markdown\Blocks;
use Cortext\Markdown\FileLinks;
use Cortext\Markdown\FileReading;
use Cortext\Markdown\FrontMatter;
use Cortext\Markdown\MarkdownToBlocks;
use Cortext\Markdown\Names;
use Cortext\Markdown\Properties;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Templates;
use WP_Error;

final class Importer {

	/** Post meta with what a document came from. */
	public const META_SOURCE = '_cortext_markdown_source';

	/** Post meta with the page that holds the import a document came in. */
	public const META_ROOT = '_cortext_markdown_root';

	/** Post meta a document has until it's whole: the import, and `:text` once its text is in. */
	public const META_PENDING = '_cortext_markdown_pending';

	/**
	 * Post meta a document has while its front matter is left out: `1`, or
	 * the import that's adding it.
	 */
	public const META_LEFT_OUT = '_cortext_markdown_left_out';

	/** Documents looked up at once. */
	private const BATCH = 100;

	/** Times something can take the request down before it's left out. */
	public const MAX_TRIES = 2;

	private const PHASES = array( 'match', 'create', 'properties', 'write', 'members' );

	/** Lists kept next to the files. */
	private const FOUND   = 'found.txt';
	private const MADE    = 'made.txt';
	private const COPIED  = 'copied.txt';
	private const MEMBERS = 'members.txt';

	/** What the import knows about a document. */
	private const IS_NEW   = 'new';
	private const IS_WHOLE = 'whole';
	private const IS_BARE  = 'bare';
	private const IS_OUT   = 'out';

	/** Works as the answer of a step that ran out of time. */
	private const LATER = 'later';

	private Plan $plan;

	/**
	 * What reading said about each file.
	 *
	 * @var array<int,array>
	 */
	private array $looks;

	/**
	 * Progress, saved with the upload.
	 *
	 * @var array<string,mixed>
	 */
	private array $progress;

	private Report $report;

	/**
	 * Document of each node, and what's known about it.
	 *
	 * @var array<int,array{int,string}>
	 */
	private array $made = array();

	/**
	 * Attachment of each file, or why there's none.
	 *
	 * @var array<string,int|array{string,string}>
	 */
	private array $copied = array();

	/**
	 * Whether the last request may have died after making a document and
	 * before noting it.
	 *
	 * @var bool
	 */
	private bool $may_be_there = true;

	/**
	 * When each document being filled was last edited, in UTC, by document
	 * ID.
	 *
	 * @var array<int,string>
	 */
	private array $edited = array();

	/**
	 * Picks up an import where it was, or starts it.
	 *
	 * @param MarkdownUpload $upload          Files, already unpacked and read.
	 * @param bool           $with_properties Whether their front matter comes in too. One that was started
	 *                                        goes on with what it started with.
	 */
	public function __construct( private MarkdownUpload $upload, bool $with_properties = true ) {
		$this->plan     = $upload->plan();
		$this->looks    = $upload->looks();
		$this->progress = $upload->progress() ?? array(
			// The plan goes with the files, and this is asked for after.
			'title'           => $this->plan->title,
			'phase'           => self::PHASES[0],
			'at'              => 0,
			'total'           => count( $this->plan->nodes ),
			'tries'           => array(),
			'root'            => -1,
			'with_properties' => $with_properties,
			'collection'      => 0,
			'created'         => 0,
			'already'         => 0,
			'others'          => 0,
			'lost'            => 0,
			'report'          => array(),
		);
		$this->report   = new Report( $this->progress['report'] );
		foreach ( $upload->notes( self::MADE ) as list( $node, $id, $state ) ) {
			$this->made[ $node ] = array( $id, $state );
		}
		foreach ( $upload->notes( self::COPIED ) as list( $path, $result ) ) {
			$this->copied[ $path ] = $result;
		}
	}

	/**
	 * Goes on until it's done or the time is up. Something always gets
	 * done, however little time there is.
	 *
	 * @param float $deadline When to stop, as `microtime( true )`.
	 * @return array<string,mixed> Progress.
	 */
	public function run( float $deadline ): array {
		$keep_edited = fn( array $data, array $post ): array => $this->with_edited_date( $data, $post );
		// After everything else that has a say in it.
		add_filter( 'wp_insert_post_data', $keep_edited, 100, 2 );
		try {
			// What's in the files is where a document's history starts.
			return RevisionThrottle::with_suppression( fn(): array => $this->go_on( $deadline ) );
		} finally {
			remove_filter( 'wp_insert_post_data', $keep_edited, 100 );
		}
	}

	/**
	 * When a document was last edited, which isn't when the import saves
	 * it: what its file says, or else what it was.
	 *
	 * @param array $data Post about to be saved.
	 * @param array $post Post as it was asked for.
	 */
	private function with_edited_date( array $data, array $post ): array {
		$id  = (int) ( $post['ID'] ?? 0 );
		$was = $id > 0 && Document::POST_TYPE === $data['post_type'] ? get_post( $id ) : null;
		if ( null !== $was ) {
			$data['post_modified_gmt'] = $this->edited[ $id ] ?? $was->post_modified_gmt;
			$data['post_modified']     = get_date_from_gmt( $data['post_modified_gmt'] );
		}
		return $data;
	}

	/**
	 * Does what `run()` says.
	 *
	 * @param float $deadline When to stop.
	 * @return array<string,mixed> Progress.
	 */
	private function go_on( float $deadline ): array {
		do {
			$phase = (string) $this->progress['phase'];
			$step  = match ( $phase ) {
				'match'      => $this->match(),
				'create'     => $this->create(),
				'properties' => $this->make_properties(),
				'write'      => $this->write( $deadline ),
				'members'    => $this->add_members(),
			};
			if ( self::LATER === $step ) {
				break;
			}
			if ( true === $step ) {
				$next = self::PHASES[ (int) array_search( $phase, self::PHASES, true ) + 1 ] ?? 'done';

				$this->progress['phase'] = $next;
				$this->progress['at']    = 0;
			} else {
				++$this->progress['at'];
			}
			$this->progress['tries'] = array();
			if ( 'done' === $this->progress['phase'] ) {
				return $this->finish();
			}
			$this->keep();
		} while ( microtime( true ) < $deadline );

		return $this->progress;
	}

	private function keep(): void {
		$this->progress['report'] = $this->report->to_array();
		$this->upload->keep( $this->progress );
	}

	/**
	 * Notes what's about to be done, before doing it, so a request that dies
	 * leaves word of what it was.
	 *
	 * @param string $unit What.
	 * @return bool False when it took too many requests down already.
	 */
	private function begin( string $unit ): bool {
		$tries = ( $this->progress['tries'][ $unit ] ?? 0 ) + 1;
		if ( $tries > self::MAX_TRIES ) {
			return false;
		}
		$this->progress['tries'][ $unit ] = $tries;
		$this->keep();
		return true;
	}

	/**
	 * What a document comes from, as its meta says it: a file by where it
	 * was and what it held, so one that changed is another; a folder, and a
	 * list of a collection's documents, only by where it was.
	 *
	 * @param int $index Node.
	 */
	private function source( int $index ): string {
		$node  = $this->plan->nodes[ $index ];
		$where = substr( '' === $node['path'] ? $node['folder'] : $node['path'], strlen( $this->plan->base ) );
		if ( '' === $node['path'] || '' !== $this->looks[ $index ]['why'] ) {
			return sha1( "folder\n" . $where );
		}
		return $node['collection'] ? sha1( "collection\n" . $where ) : sha1( "file\n" . $where . "\n" . $this->looks[ $index ]['hash'] );
	}

	/**
	 * Documents that came from the given sources and are still here, for
	 * someone who can edit them.
	 *
	 * @param string[] $sources Sources.
	 * @return array<int,array{source:string,id:int,root:int,pending:string,is_bare:bool}> `root` is -1 when a
	 *                                                                                      request died while
	 *                                                                                      making it.
	 */
	private static function documents_from( array $sources ): array {
		$posts = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'private', 'draft', 'publish', 'pending', 'future', Documents::STATUS_ARCHIVED ),
				'posts_per_page' => -1,
				'orderby'        => 'ID',
				'order'          => 'ASC',
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => self::META_SOURCE,
						'value'   => $sources,
						'compare' => 'IN',
					),
				),
			)
		);
		$found = array();
		foreach ( $posts as $post ) {
			if ( current_user_can( 'edit_post', $post->ID ) ) {
				$found[] = array(
					'source'  => (string) get_post_meta( $post->ID, self::META_SOURCE, true ),
					'id'      => $post->ID,
					'root'    => metadata_exists( 'post', $post->ID, self::META_ROOT ) ? (int) get_post_meta( $post->ID, self::META_ROOT, true ) : -1,
					'pending' => (string) get_post_meta( $post->ID, self::META_PENDING, true ),
					'is_bare' => metadata_exists( 'post', $post->ID, self::META_LEFT_OUT ),
				);
			}
		}
		return $found;
	}

	/**
	 * Looks for documents an earlier import made from these files.
	 *
	 * @return bool True once every file was looked for.
	 */
	private function match(): bool {
		$sources = array();
		$count   = count( $this->plan->nodes );
		$from    = $this->progress['at'] * self::BATCH;
		$to      = min( $count, $from + self::BATCH );
		for ( $i = $from; $i < $to; $i++ ) {
			$sources[ $this->source( $i ) ] = $i;
		}
		foreach ( self::documents_from( array_keys( $sources ) ) as $found ) {
			$this->upload->note( self::FOUND, array( $sources[ $found['source'] ], $found['id'], $found['root'], $found['pending'], $found['is_bare'] ) );
		}
		if ( $from + self::BATCH < $count ) {
			return false;
		}

		// Everything matched has to sit under one page: the one with most of
		// these files, if it's still here. Fewer may be anyone's, like a
		// license in two projects, and an empty file says nothing unless
		// they all are. An import that was dropped halfway goes on where it
		// was, however little it made.
		$files = array_filter( $this->looks, static fn( array $look ): bool => '' === $look['why'] );
		$files = array_filter( $files, static fn( array $look ): bool => empty( $look['empty'] ) ) ?: $files; // phpcs:ignore Universal.Operators.DisallowShortTernary.Found
		$roots = array();
		$begun = array();
		$found = $this->upload->notes( self::FOUND );
		foreach ( $found as list( $index, $id, $root, $pending ) ) {
			if ( isset( $files[ $index ] ) && ( 0 === $root ) === ( '' === $this->plan->title ) && ( 0 === $root || self::is_live( $root ) ) ) {
				$roots[ $root ][ $index ] = true;
				if ( '' !== $pending ) {
					$begun[ $root ] = true;
				}
			}
		}
		$roots = array_filter( $roots, static fn( array $in, int $root ): bool => isset( $begun[ $root ] ) || count( $in ) * 2 > count( $files ), ARRAY_FILTER_USE_BOTH );
		if ( array() === $roots ) {
			return true;
		}
		uasort( $roots, static fn( array $a, array $b ): int => count( $b ) <=> count( $a ) );
		$this->progress['root'] = (int) array_key_first( $roots );
		foreach ( $found as list( $index, $id, $root, $pending, $is_bare ) ) {
			if ( $root !== $this->progress['root'] || isset( $this->made[ $index ] ) ) {
				continue;
			}
			$this->note_made( $index, $id, '' !== $pending ? self::IS_NEW : ( $is_bare ? self::IS_BARE : self::IS_WHOLE ) );
			// One left halfway comes in now, so it counts as made.
			++$this->progress[ '' === $pending ? 'already' : 'created' ];
			if ( '' === $pending && get_current_user_id() !== (int) get_post_field( 'post_author', $id ) ) {
				++$this->progress['others'];
			}
		}
		return true;
	}

	/**
	 * Whether a document is here, and not in the trash.
	 *
	 * @param int $id Document ID.
	 */
	private static function is_live( int $id ): bool {
		$post = get_post( $id );
		return null !== $post && Document::POST_TYPE === $post->post_type && 'trash' !== $post->post_status && current_user_can( 'edit_post', $id );
	}

	/**
	 * Notes the document of a node.
	 *
	 * @param int    $index Node.
	 * @param int    $id    Document ID, or 0 when it's left out.
	 * @param string $state One of the constants.
	 */
	private function note_made( int $index, int $id, string $state ): void {
		$this->made[ $index ] = array( $id, $state );
		$this->upload->note( self::MADE, array( $index, $id, $state ) );
	}

	/**
	 * Makes the next empty document.
	 *
	 * @return bool True once they're all made.
	 */
	private function create(): bool {
		$index = (int) $this->progress['at'];
		if ( $this->progress['root'] < 0 ) {
			if ( '' === $this->plan->title ) {
				$this->progress['root'] = 0;
			} else {
				$root = $this->begin( 'root' ) ? $this->make( sha1( "root\n" . $this->upload->id() ), $this->plan->title, 0, 0, false ) : new WP_Error( Report::CAUSE_SAVE_ERROR );
				// Without it the documents still come in, at the top.
				$this->progress['root'] = is_wp_error( $root ) ? 0 : $root;
			}
			$this->keep();
		}
		if ( ! isset( $this->plan->nodes[ $index ] ) ) {
			return true;
		}
		if ( isset( $this->made[ $index ] ) ) {
			return false;
		}

		$node  = $this->plan->nodes[ $index ];
		$look  = $this->looks[ $index ] ?? array( 'why' => '', 'title' => '' ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$title = '' === $look['title'] ? $node['title'] : $look['title'];
		if ( '' !== $look['why'] ) {
			$is_large = MarkdownUpload::TOO_LARGE === $look['why'];
			$this->lose( Report::UNREADABLE, $node['path'], $is_large ? Report::CAUSE_FILE_TOO_LARGE : Report::CAUSE_FILE_DAMAGED, $is_large ? (string) size_format( MarkdownUpload::MAX_FILE_BYTES ) : $look['why'] );
			if ( ! $node['holds'] ) {
				$this->note_made( $index, 0, self::IS_OUT );
				return false;
			}
		}

		$is_empty = '' === $node['path'] || '' !== $look['why'];
		$id       = $this->begin( 'create:' . $index )
			? $this->make( $this->source( $index ), $title, $this->holder( $index ), $this->progress['root'], ! $is_empty )
			: new WP_Error( Report::CAUSE_SAVE_ERROR );
		if ( is_wp_error( $id ) ) {
			$this->lose( Report::SAVE_FAILED, '' === $node['path'] ? $node['folder'] : $node['path'], Report::CAUSE_SAVE_ERROR, $id->get_error_message() );
			$this->note_made( $index, 0, self::IS_OUT );
			return false;
		}
		$this->note_made( $index, $id, $is_empty ? self::IS_WHOLE : self::IS_NEW );
		++$this->progress['created'];
		return false;
	}

	/**
	 * Document a node goes in: the nearest one above it that was made.
	 *
	 * @param int $index Node.
	 */
	private function holder( int $index ): int {
		for ( $up = $this->plan->nodes[ $index ]['parent']; $up >= 0; $up = $this->plan->nodes[ $up ]['parent'] ) {
			$id = $this->made[ $up ][0] ?? 0;
			if ( $id > 0 && self::is_live( $id ) ) {
				return $id;
			}
		}
		return max( 0, (int) $this->progress['root'] );
	}

	/**
	 * Makes an empty document that says where it came from from the start,
	 * or finds the one a request made just before it died.
	 *
	 * @param string $source Source.
	 * @param string $title  Title.
	 * @param int    $holder Page it goes in, or 0.
	 * @param int    $root   Page that holds the import, or 0.
	 * @param bool   $has_text Whether it's waiting for the text of a file.
	 * @return int|WP_Error
	 */
	private function make( string $source, string $title, int $holder, int $root, bool $has_text = true ) {
		$meta = array(
			self::META_SOURCE       => $source,
			Document::IMPORTED_META => current_time( 'mysql', true ),
		);
		if ( $has_text ) {
			$meta[ self::META_PENDING ] = $this->upload->id();
		}
		// Last, so one without it is one that wasn't made whole.
		$meta[ self::META_ROOT ] = $root;

		if ( $this->may_be_there ) {
			$this->may_be_there = false;
			foreach ( self::documents_from( array( $source ) ) as $found ) {
				$is_half_made = $found['root'] < 0;
				if ( $is_half_made ) {
					foreach ( $meta as $key => $value ) {
						update_post_meta( $found['id'], $key, $value );
					}
				}
				if ( $is_half_made || ( $has_text ? $this->upload->id() === $found['pending'] : $root === $found['root'] ) ) {
					return $found['id'];
				}
			}
		}
		$mark = fn( $post ) => $this->marked( $post, $meta );
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, $mark );
		try {
			// The title is text, and WordPress keeps titles as HTML.
			return FileReading::insert( str_replace( array( '<', '>' ), array( '&lt;', '&gt;' ), $title ), $holder );
		} finally {
			remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, $mark );
		}
	}

	/**
	 * A post about to be saved, with meta to save along with it.
	 *
	 * @param object|WP_Error     $post Post, as the REST API prepares it.
	 * @param array<string,mixed> $meta Meta.
	 * @return object|WP_Error
	 */
	private function marked( $post, array $meta ) {
		if ( ! is_wp_error( $post ) ) {
			$post->meta_input = $meta + ( $post->meta_input ?? array() );
		}
		return $post;
	}

	/**
	 * Counts something that doesn't come in, and says so in the report,
	 * under the page that holds the import.
	 *
	 * @param string $reason Why, as the report has it.
	 * @param string $path   File.
	 * @param string $cause  Cause, as the report has it.
	 * @param string $detail What the cause refers to.
	 */
	private function lose( string $reason, string $path, string $cause, string $detail = '' ): void {
		++$this->progress['lost'];
		$base = MarkdownUpload::IS_OUTSIDE === $detail || ! str_starts_with( $path, $this->plan->base ) ? 0 : strlen( $this->plan->base );
		$this->report->add( $reason, 'file', max( 0, (int) $this->progress['root'] ), 1, substr( $path, $base ), $cause, $detail );
	}

	/**
	 * Makes the collection for the front matter no collection has a place
	 * for, named after the files, then its properties one by one.
	 *
	 * @return bool True once they're all made.
	 */
	private function make_properties(): bool {
		$is_needed = false;
		foreach ( $this->made as $index => list( , $state ) ) {
			$is_needed = $is_needed || ( in_array( $state, array( self::IS_NEW, self::IS_BARE ), true ) && ! empty( $this->looks[ $index ]['own'] ) );
		}
		$properties = $is_needed && $this->progress['with_properties'] ? $this->upload->properties() : array();
		if ( array() === $properties ) {
			return true;
		}

		$root = (int) $this->progress['root'];
		if ( 0 === $this->progress['collection'] ) {
			$source = sha1( "properties\n" . $root );
			foreach ( 0 === $root ? array() : self::documents_from( array( $source ) ) as $found ) {
				$this->progress['collection'] = $found['id'];
				if ( $found['root'] < 0 ) {
					// The request that made it died before saying when.
					update_post_meta( $found['id'], Document::IMPORTED_META, current_time( 'mysql', true ) );
				}
			}
			if ( 0 === $this->progress['collection'] ) {
				$id = $this->begin( 'properties' ) ? $this->make( $source, $this->upload->collection_title(), $root, $root, false ) : new WP_Error( Report::CAUSE_SAVE_ERROR );
				if ( is_wp_error( $id ) ) {
					// Each document says which of its properties are missing.
					return true;
				}
				$this->progress['collection'] = $id;
			}
		}

		$collection = (int) $this->progress['collection'];
		$property   = $properties[ $this->progress['at'] ] ?? null;
		if ( null === $property ) {
			// A request that ended right after adding a property didn't get to its table.
			if ( array() !== Document::collection_field_ids( $collection ) ) {
				( new TraitTaxonomy() )->ensure_mirror_term( $collection );
			}
			return true;
		}
		$names = array_map( array( Names::class, 'title' ), Document::collection_field_ids( $collection ) );
		if ( in_array( $property['name'], $names, true ) || ! $this->begin( 'property:' . $property['name'] ) ) {
			return false;
		}
		$field = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title'   => $property['name'],
				'type'    => $property['type'],
				'options' => array_map(
					static fn( string $option ): array => array(
						'value' => $option,
						'label' => $option,
					),
					$property['options']
				),
			)
		);
		if ( ! is_wp_error( $field ) ) {
			Document::register_meta_of_field( (int) $field['id'] );
		}
		return false;
	}

	/**
	 * Fills the next document: the files it uses, then its text, then its
	 * properties.
	 *
	 * @param float $deadline When to stop copying files.
	 * @return bool|string True once they're all filled.
	 */
	private function write( float $deadline ) {
		$index = (int) $this->progress['at'];
		$node  = $this->plan->nodes[ $index ] ?? null;
		if ( null === $node ) {
			return true;
		}
		list( $id, $state ) = $this->made[ $index ] ?? array( 0, self::IS_OUT );

		$is_list = $node['collection'] && $id > 0 && '' === $this->looks[ $index ]['why'];
		$is_late = self::IS_BARE === $state && $this->progress['with_properties'];
		if ( self::IS_NEW !== $state && ! $is_list && ! $is_late ) {
			return false;
		}
		$file = (string) $this->upload->path( $node['path'] );
		if ( '' === $file ) {
			$this->lose( Report::UNREADABLE, $node['path'], Report::CAUSE_FILE_DAMAGED );
			return false;
		}
		if ( ! $this->begin( 'read:' . $index ) ) {
			$this->lose( Report::SAVE_FAILED, $node['path'], Report::CAUSE_SAVE_ERROR );
			return false;
		}
		list( $data, $body ) = FrontMatter::split( (string) file_get_contents( $file ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		if ( $node['collection'] ) {
			$body = $this->without_members( $index, $body );
		}
		if ( self::IS_NEW !== $state && ! $is_late ) {
			return false;
		}
		if ( ! self::is_live( $id ) ) {
			// Someone deleted it while the import ran: they don't want it.
			return false;
		}
		if ( $is_late ) {
			unset( $this->progress['tries'][ 'read:' . $index ] );
			$this->add_left_out( $index, $id, $data );
			return false;
		}

		// The files first, one at a time.
		$uses   = array();
		$note   = function ( string $name ) use ( $node, &$uses ): ?int {
			$found = $this->plan->find( $node['path'], $name );
			if ( null !== $found && 'file' === $found[0] ) {
				$uses[ $found[1] ] = true;
			}
			return null;
		};
		$reader = new MarkdownToBlocks( new FileLinks( $note ) );
		$reader->convert( $body );
		// What comes next may take the request down; reading it didn't.
		unset( $this->progress['tries'][ 'read:' . $index ] );
		$cover = self::cover_name( $data );
		if ( '' !== $cover ) {
			$note( $cover );
		}
		foreach ( array_keys( $uses ) as $path ) {
			$path = (string) $path;
			if ( isset( $this->copied[ $path ] ) ) {
				continue;
			}
			$this->copy( $path, $id );
			if ( microtime( true ) >= $deadline ) {
				$this->progress['tries'] = array();
				$this->keep();
				return self::LATER;
			}
		}

		if ( ! $this->begin( 'write:' . $index ) ) {
			$this->lose( Report::SAVE_FAILED, $node['path'], Report::CAUSE_SAVE_ERROR );
			return false;
		}
		FileReading::with_clean_html(
			function () use ( $index, $id, $data, $body ): void {
				$this->fill( $index, $id, $data, $body );
			}
		);
		return false;
	}

	/**
	 * Copies a file into the media library and notes how it went.
	 *
	 * @param string $path        Path in the upload.
	 * @param int    $document_id Document that uses it.
	 */
	private function copy( string $path, int $document_id ): void {
		$file = (string) $this->upload->path( $path );
		if ( '' === $file ) {
			$result = new WP_Error( Report::CAUSE_FILE_NOT_IN_EXPORT );
		} elseif ( $this->begin( 'file:' . $path ) ) {
			// A photo says its own title and caption.
			$result = FileReading::with_clean_html( static fn() => Attachments::copy( $file, wp_basename( $path ), $document_id ) );
		} else {
			// Its other sizes may be what takes the request down, with the
			// file itself in place.
			$there  = Attachments::find( $file );
			$result = $there > 0 ? $there : new WP_Error( Report::CAUSE_FILE_FAILED );
		}
		$this->copied[ $path ] = is_wp_error( $result ) ? array( (string) $result->get_error_code(), $result->get_error_message() ) : $result;
		$this->upload->note( self::COPIED, array( $path, $this->copied[ $path ] ) );
	}

	/**
	 * Saves a file's text and properties in its document.
	 *
	 * @param int                 $index Node.
	 * @param int                 $id    Document ID.
	 * @param array<string,mixed> $data  Front matter entries.
	 * @param string              $body  Markdown.
	 */
	private function fill( int $index, int $id, array $data, string $body ): void {
		$node    = $this->plan->nodes[ $index ];
		$missing = array();
		$failed  = array();
		$resolve = function ( string $name ) use ( $node, &$missing, &$failed ): ?int {
			$found = $this->plan->find( $node['path'], $name );
			if ( null === $found ) {
				$missing[ $name ] = Report::CAUSE_NOT_IN_EXPORT;
				return null;
			}
			if ( 'node' === $found[0] ) {
				$to = $this->made[ $found[1] ][0] ?? 0;
				if ( $to > 0 && self::is_live( $to ) ) {
					return $to;
				}
				$missing[ $name ] = Report::CAUSE_PAGE_NOT_IMPORTED;
				return null;
			}
			$copy = $this->copied[ $found[1] ] ?? array( Report::CAUSE_FILE_FAILED, '' );
			if ( is_int( $copy ) && null !== get_post( $copy ) ) {
				return $copy;
			}
			$failed[ $found[1] ] = is_int( $copy ) ? array( Report::CAUSE_FILE_FAILED, '' ) : $copy;
			return null;
		};

		$values  = array( 'meta' => array() );
		$dropped = array();
		$icon    = $data['icon'] ?? null;
		if ( null !== $icon && '' !== $icon ) {
			$icon = FileReading::icon( $icon );
			if ( '' === $icon ) {
				$dropped[] = 'icon';
			} else {
				$values['meta'][ DocumentIdentity::META_KEY ] = $icon;
			}
		}
		if ( isset( $data['cover'] ) && '' !== $data['cover'] ) {
			$name  = self::cover_name( $data );
			$cover = '' === $name ? FileReading::image( $data['cover'] ) : (int) $resolve( $name );
			if ( $cover > 0 && wp_attachment_is_image( $cover ) ) {
				$values['featured_media'] = $cover;
			} else {
				$dropped[] = 'cover';
			}
		}
		$found = $this->upload->entries( $data );
		if ( null !== $found['created'] ) {
			$values['date_gmt'] = str_replace( ' ', 'T', $found['created'] );
		}

		// A request that died while saving it leaves what it was before in a
		// cache that outlives requests, and saving again would put it back.
		clean_post_cache( $id );
		$post              = get_post( $id );
		$title             = html_entity_decode( $post->post_title, ENT_QUOTES | ENT_HTML5 );
		$reader            = new MarkdownToBlocks( new FileLinks( $resolve ) );
		$values['content'] = FileReading::content( $body, $reader, isset( $values['meta'][ DocumentIdentity::META_KEY ] ), isset( $values['featured_media'] ), $title );

		if ( ! str_ends_with( (string) get_post_meta( $id, self::META_PENDING, true ), ':text' ) ) {
			if ( ! self::is_untouched( $post->post_content ) && $post->post_content !== $values['content'] ) {
				// Someone wrote in it before its text got here. That one is
				// theirs, and the file gets another.
				$this->let_go( $id );
				$id = $this->make( $this->source( $index ), $title, $this->holder( $index ), (int) $this->progress['root'] );
				if ( is_wp_error( $id ) ) {
					$this->lose( Report::SAVE_FAILED, $node['path'], Report::CAUSE_SAVE_ERROR, $id->get_error_message() );
					return;
				}
				$this->note_made( $index, $id, self::IS_NEW );
				++$this->progress['created'];
			}
			$meta = array( self::META_PENDING => $this->upload->id() . ':text' );
			if ( null !== $found['created'] ) {
				$meta[ Document::CREATED_BEFORE_IMPORT_META ] = '1';
			}
			$mark = fn( $post ) => $this->marked( $post, $meta );
			add_filter( 'rest_pre_insert_' . Document::POST_TYPE, $mark );
			if ( null !== $found['edited'] ) {
				$this->edited[ $id ] = $found['edited'];
			}
			try {
				$saved = FileReading::save( $id, $values );
			} finally {
				unset( $this->edited[ $id ] );
				remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, $mark );
			}
			if ( is_wp_error( $saved ) ) {
				$this->lose( Report::SAVE_FAILED, $node['path'], Report::CAUSE_SAVE_ERROR, $saved->get_error_message() );
				return;
			}
		}

		$dropped = array_merge( $dropped, $this->fill_traits( $id, $data ) );
		if ( $this->progress['with_properties'] ) {
			$dropped = array_merge( $dropped, $this->fill_properties( $id, $found['own'] ) );
			delete_post_meta( $id, self::META_LEFT_OUT );
		} elseif ( $this->looks[ $index ]['own'] ) {
			update_post_meta( $id, self::META_LEFT_OUT, '1' );
		}
		if ( $node['collection'] && $this->has_members( $index ) ) {
			$made = FileReading::save( $id, array( 'cortext_collection' => true ) );
			if ( is_wp_error( $made ) ) {
				$this->report->add( Report::SAVE_FAILED, 'collection', $id, 1, '', Report::CAUSE_SAVE_ERROR, $made->get_error_message() );
			}
		}
		// History starts with the document as it came, properties included.
		RevisionThrottle::settle( $id );
		delete_post_meta( $id, self::META_PENDING );
		$this->note_made( $index, $id, self::IS_WHOLE );

		foreach ( $missing as $name => $cause ) {
			$this->report->add( Report::LINK_NOT_IMPORTED, 'link', $id, 1, (string) $name, $cause );
		}
		foreach ( $failed as $path => list( $cause, $detail ) ) {
			$this->report->add( Report::FILE_NOT_COPIED, 'file', $id, 1, wp_basename( (string) $path ), $cause, $detail );
		}
		foreach ( array_unique( $dropped ) as $name ) {
			$this->report->add( Report::PROPERTY_NOT_IMPORTED, 'property', $id, 1, $name );
		}
		foreach ( $found['unused'] as $name ) {
			$this->report->add( Report::DATE_NOT_USED, 'property', $id, 1, $name );
		}
	}

	/**
	 * Adds the front matter an earlier import left out, and nothing else: a
	 * property someone filled in since stays as it is.
	 *
	 * @param int                 $index Node.
	 * @param int                 $id    Document ID.
	 * @param array<string,mixed> $data  Front matter entries.
	 */
	private function add_left_out( int $index, int $id, array $data ): void {
		$own = $this->upload->entries( $data )['own'];
		if ( ! $this->begin( 'write:' . $index ) ) {
			foreach ( array_keys( EntryTypes::properties_in( $own ) ) as $name ) {
				$this->report->add( Report::PROPERTY_NOT_IMPORTED, 'property', $id, 1, (string) $name );
			}
			return;
		}
		// What a request that died left there is this import's, not someone's.
		$is_started = $this->upload->id() === get_post_meta( $id, self::META_LEFT_OUT, true );
		update_post_meta( $id, self::META_LEFT_OUT, $this->upload->id() );
		$dropped = FileReading::with_clean_html( fn(): array => $this->fill_properties( $id, $own, ! $is_started ) );
		if ( in_array( (int) $this->progress['collection'], ( new Documents() )->membership_ids( $id ), true ) ) {
			delete_post_meta( $id, self::META_LEFT_OUT );
			$this->note_made( $index, $id, self::IS_WHOLE );
		}
		foreach ( array_unique( $dropped ) as $name ) {
			$this->report->add( Report::PROPERTY_NOT_IMPORTED, 'property', $id, 1, $name );
		}
	}

	/**
	 * Puts a document in the collections its file names, with their
	 * properties.
	 *
	 * @param int                 $id   Document ID.
	 * @param array<string,mixed> $data Front matter entries.
	 * @return string[] Entries that couldn't be.
	 */
	private function fill_traits( int $id, array $data ): array {
		if ( empty( $data[ Properties::TRAITS ] ) ) {
			return array();
		}
		$names = array_values( array_filter( (array) $data[ Properties::TRAITS ], 'is_string' ) );
		return self::save_set( $id, ( new Properties() )->resolve( array( Properties::TRAITS => $names ) + $data, FileReading::RESERVED ) );
	}

	/**
	 * Saves the rest of a file's properties, in the collection made for
	 * them.
	 *
	 * @param int                 $id         Document ID.
	 * @param array<string,mixed> $own        Front matter entries that make properties.
	 * @param bool                $only_empty Whether to leave alone the properties that have a value.
	 * @return string[] Entries that couldn't be.
	 */
	private function fill_properties( int $id, array $own, bool $only_empty = false ): array {
		$own        = EntryTypes::properties_in( $own );
		$collection = (int) $this->progress['collection'];
		if ( array() === $own || ! Document::is_collection( $collection ) ) {
			return array_map( 'strval', array_keys( $own ) );
		}
		$fields = array();
		foreach ( Document::collection_field_ids( $collection ) as $field ) {
			$fields[ Names::title( $field ) ] = (string) get_post_meta( $field, 'type', true );
		}
		$dropped = array_keys( array_diff_key( $own, $fields ) );
		$own     = array_intersect_key( $own, $fields );
		foreach ( $own as $name => $value ) {
			$own[ $name ] = EntryTypes::value( $value, $fields[ $name ] );
		}
		if ( array() !== $own ) {
			$set = ( new Properties() )->resolve( array( Properties::TRAITS => array( Names::of( $collection ) ) ) + $own, EntryTypes::UNDERSTOOD );
			if ( $only_empty ) {
				$set['meta'] = array_filter( $set['meta'], static fn( $key ): bool => ! metadata_exists( 'post', $id, (string) $key ), ARRAY_FILTER_USE_KEY );
			}
			$dropped = array_merge( $dropped, self::save_set( $id, $set ) );
		}
		return array_map( 'strval', $dropped );
	}

	/**
	 * Saves collections and property values in a document.
	 *
	 * @param int   $id  Document ID.
	 * @param array $set What `Properties::resolve()` gives.
	 * @return string[] What couldn't be.
	 */
	private static function save_set( int $id, array $set ): array {
		$dropped = $set['unresolved'];
		if ( is_wp_error( FileReading::save( $id, array(), $set['collections'] ) ) ) {
			$dropped[] = Properties::TRAITS;
		} elseif ( array() !== $set['meta'] && is_wp_error( FileReading::save( $id, array( 'meta' => $set['meta'] ) ) ) ) {
			// One value the site won't take shouldn't cost the others.
			foreach ( $set['meta'] as $key => $value ) {
				if ( is_wp_error( FileReading::save( $id, array( 'meta' => array( $key => $value ) ) ) ) ) {
					$dropped[] = Names::title( (int) preg_replace( '/\D+/', '', (string) $key ) );
				}
			}
		}
		return array_map( 'strval', $dropped );
	}

	/**
	 * Whether a document has nothing anyone wrote.
	 *
	 * @param string $content Block markup.
	 */
	private static function is_untouched( string $content ): bool {
		// A document starts with the blocks of its header.
		$blank = array( null, 'core/paragraph', ...Templates::HEADER_BLOCKS );
		foreach ( Blocks::parse( $content ) as $block ) {
			if ( ! in_array( $block['blockName'], $blank, true ) || '' !== trim( wp_strip_all_tags( $block['innerHTML'] ) ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Leaves a document out of the import from now on.
	 *
	 * @param int $id Document ID.
	 */
	private function let_go( int $id ): void {
		delete_post_meta( $id, self::META_SOURCE );
		delete_post_meta( $id, self::META_ROOT );
		delete_post_meta( $id, self::META_PENDING );
		delete_post_meta( $id, self::META_LEFT_OUT );
		delete_post_meta( $id, Document::IMPORTED_META );
		delete_post_meta( $id, Document::CREATED_BEFORE_IMPORT_META );
	}

	/**
	 * What a file calls the image of its cover, or empty when it isn't one
	 * of the files.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 */
	private static function cover_name( array $data ): string {
		$cover = is_string( $data['cover'] ?? null ) ? trim( $data['cover'] ) : '';
		if ( preg_match( '/^!?\[\[([^\]|]+)/', $cover, $found ) ) {
			return trim( $found[1] );
		}
		return str_contains( $cover, '://' ) || str_starts_with( $cover, '/' ) ? '' : rawurldecode( $cover );
	}

	/**
	 * The text of a list of a collection's documents, without the lines that
	 * only link to one. The documents it links to are noted as in it.
	 *
	 * @param int    $index Node.
	 * @param string $body  Markdown.
	 */
	private function without_members( int $index, string $body ): string {
		$from    = $this->plan->nodes[ $index ]['path'];
		$members = array();
		$find    = function ( string $name ) use ( $from, &$members ): bool {
			$found = $this->plan->find( $from, $name );
			if ( null === $found || 'node' !== $found[0] || $this->plan->nodes[ $found[1] ]['collection'] || ( $this->made[ $found[1] ][0] ?? 0 ) < 1 ) {
				return false;
			}
			$members[ $found[1] ] = true;
			return true;
		};

		$lines = array();
		foreach ( explode( "\n", $body ) as $line ) {
			$only = null;
			if ( preg_match( '/^\s*(?:[-*+]|\d+[.)])\s+\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|[^\[\]]+)?\]\]\s*$/', $line, $found ) ) {
				$only = trim( $found[1] );
			} elseif ( preg_match( '/^\s*(?:[-*+]|\d+[.)])\s+\[(?:[^\[\]\\\\]|\\\\.)*\]\(\s*(?:<([^>]+)>|([^\s?#]+))(?:[?#]\S*)?\s*\)\s*$/', $line, $found ) ) {
				$url  = '' !== $found[1] ? $found[1] : $found[2];
				$only = str_contains( $url, '://' ) ? null : rawurldecode( $url );
			}
			if ( null === $only || ! $find( $only ) ) {
				$lines[] = $line;
			}
		}
		$body   = implode( "\n", $lines );
		$reader = new MarkdownToBlocks(
			new FileLinks(
				static function ( string $name ) use ( $find ): ?int {
					$find( $name );
					return null;
				}
			)
		);
		$reader->convert( $body );
		foreach ( array_keys( $members ) as $member ) {
			$this->upload->note( self::MEMBERS, array( $index, $member ) );
		}
		return $body;
	}

	/**
	 * Whether any document goes in a list.
	 *
	 * @param int $index Node.
	 */
	private function has_members( int $index ): bool {
		return in_array( $index, array_column( $this->members(), 0 ), true );
	}

	/**
	 * Which documents go in which lists: the ones each list names so far,
	 * and the ones that name the list themselves.
	 *
	 * @return array<int,array{int,int}> A list and a document, as nodes.
	 */
	private function members(): array {
		$pairs = $this->upload->notes( self::MEMBERS );
		foreach ( $this->looks as $index => $look ) {
			foreach ( ( $this->made[ $index ][0] ?? 0 ) > 0 ? $look['lists'] : array() as $list ) {
				$pairs[] = array( $list, $index );
			}
		}
		return array_values( array_unique( $pairs, SORT_REGULAR ) );
	}

	/**
	 * Puts the next document in a collection that lists it.
	 *
	 * @return bool True once they all are.
	 */
	private function add_members(): bool {
		static $pairs = array();
		$key          = $this->upload->id();
		if ( ! isset( $pairs[ $key ] ) ) {
			$pairs = array( $key => $this->members() );
		}
		$pair = $pairs[ $key ][ $this->progress['at'] ] ?? null;
		if ( null === $pair ) {
			return true;
		}
		$collection = $this->made[ $pair[0] ][0];
		$id         = $this->made[ $pair[1] ][0];
		if ( ! self::is_live( $id ) ) {
			return false;
		}
		if ( ! Document::is_collection( $collection ) ) {
			$this->report->add( Report::PROPERTY_NOT_IMPORTED, 'property', $id, 1, $this->plan->nodes[ $pair[0] ]['title'], Report::CAUSE_SAVE_ERROR );
			return false;
		}
		if ( in_array( $collection, ( new Documents() )->membership_ids( $id ), true ) ) {
			return false;
		}
		$added = $this->begin( 'member:' . $this->progress['at'] ) ? FileReading::save( $id, array(), array( $collection ) ) : new WP_Error( Report::CAUSE_SAVE_ERROR );
		if ( is_wp_error( $added ) ) {
			$this->report->add( Report::PROPERTY_NOT_IMPORTED, 'property', $id, 1, Names::title( $collection ), Report::CAUSE_SAVE_ERROR, $added->get_error_message() );
		}
		return false;
	}

	/**
	 * Reports what's left and ends the import.
	 *
	 * @return array<string,mixed> Progress.
	 */
	private function finish(): array {
		foreach ( $this->upload->skipped() as $path => $why ) {
			$this->lose( preg_match( '/\.(?:md|markdown)$/i', (string) $path ) ? Report::UNREADABLE : Report::FILE_NOT_COPIED, (string) $path, Report::CAUSE_FILE_DAMAGED, $why );
		}
		// Documents that were here already may use them, and those weren't
		// read again.
		if ( 0 === $this->progress['already'] ) {
			foreach ( $this->plan->files as $path ) {
				if ( ! isset( $this->copied[ $path ] ) ) {
					$this->report->add( Report::FILE_NOT_COPIED, 'unused_file', max( 0, (int) $this->progress['root'] ), 1, substr( $path, strlen( $this->plan->base ) ) );
				}
			}
		}
		$this->progress['report']     = $this->report->to_array();
		$this->progress['properties'] = $this->count_properties();
		if ( '' === $this->plan->title ) {
			// One file has no page around it: the import is its document.
			$this->progress['root'] = $this->made[0][0] ?? 0;
		}
		self::store( $this->upload->id(), $this->progress, 'done', '' );
		$this->upload->finish( $this->progress );
		return $this->progress;
	}

	/**
	 * What became of the files' front matter.
	 *
	 * @return array{names:string[],left_out:int,kept:int,added:int} Documents without it, ones that had it from
	 *                                                               before in an import that leaves it out, and
	 *                                                               ones that got what was left out before.
	 */
	private function count_properties(): array {
		$counts = array( 'left_out' => 0, 'kept' => 0, 'added' => 0 ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		$states = array();
		foreach ( $this->upload->notes( self::MADE ) as list( $index, , $state ) ) {
			if ( ! empty( $this->looks[ $index ]['own'] ) ) {
				$states[ $index ][] = $state;
			}
		}
		foreach ( $states as $known ) {
			$is_whole = self::IS_WHOLE === end( $known );
			if ( $this->progress['with_properties'] ) {
				$counts['added'] += (int) ( self::IS_BARE === $known[0] && $is_whole );
			} elseif ( self::IS_WHOLE === $known[0] ) {
				++$counts['kept'];
			} elseif ( $is_whole || self::IS_BARE === $known[0] ) {
				++$counts['left_out'];
			}
		}
		return array( 'names' => array_column( $this->upload->properties(), 'name' ) ) + $counts;
	}

	/**
	 * Says in the list of imports that one never finished.
	 *
	 * @param string              $id       Upload id.
	 * @param array<string,mixed> $progress How far it got.
	 */
	public static function report_unfinished( string $id, array $progress ): void {
		$whole = 'write' === $progress['phase'] ? (int) $progress['at'] : ( 'members' === $progress['phase'] ? (int) $progress['total'] : 0 );
		self::store(
			$id,
			$progress,
			'error',
			sprintf(
				/* translators: 1: documents with their text in, 2: documents there were */
				__( 'This import stopped before finishing: %1$s of %2$s documents are complete. Import the same files again to bring in the rest.', 'cortext' ),
				number_format_i18n( $whole ),
				number_format_i18n( (int) $progress['total'] )
			)
		);
	}

	/**
	 * Adds the import to the list of them.
	 *
	 * @param string              $id       Upload id.
	 * @param array<string,mixed> $progress Progress.
	 * @param string              $status   `done` or `error`.
	 * @param string              $message  Why it stopped.
	 */
	private static function store( string $id, array $progress, string $status, string $message ): void {
		ReportStore::add(
			array(
				'id'          => $id,
				'source'      => 'markdown',
				'kind'        => 'page',
				'document_id' => max( 0, (int) $progress['root'] ),
				'status'      => $status,
				'message'     => $message,
				'processed'   => (int) $progress['created'],
				'updating'    => $progress['already'] > 0,
				'created'     => (int) $progress['created'],
				'updated'     => (int) ( $progress['properties']['added'] ?? 0 ),
				'trashed'     => 0,
				'left'        => 0,
				'skipped'     => (array) $progress['report'],
			)
		);
	}
}
