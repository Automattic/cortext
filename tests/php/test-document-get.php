<?php
/**
 * Tests for the ability that reads one document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\Abilities;
use Cortext\Abilities\DocumentGet;
use Cortext\Documents;
use Cortext\Frontend\ToDoListRenderer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Abilities_Registry;
use WP_Error;

final class Test_Document_Get extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new ToDoListRenderer() )->register();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		// The registry fires its init hooks once per process, so another test
		// class may have built it without this ability.
		( new Abilities() )->register();
		$registry = WP_Abilities_Registry::get_instance();
		if ( ! wp_has_ability( 'cortext/document-get' ) ) {
			remove_all_actions( 'wp_abilities_api_init' );
			( new DocumentGet() )->register();
			do_action( 'wp_abilities_api_init', $registry );
		}
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_is_a_read_only_cortext_ability(): void {
		$ability = wp_get_ability( 'cortext/document-get' );

		$this->assertSame( Abilities::CATEGORY, $ability->get_category() );
		$this->assertTrue( $ability->get_meta_item( 'show_in_rest' ) );
		$this->assertSame(
			array(
				'readonly'    => true,
				'destructive' => false,
				'idempotent'  => true,
			),
			$ability->get_meta_item( 'annotations' )
		);
	}

	public function test_returns_the_document_with_its_collections_and_properties(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Tasks' );
		$effort_id     = $this->add_field( $collection_id, 'Effort', 'number' );
		$notes_id      = $this->add_field( $collection_id, 'Notes', 'text' );
		$row_id        = $this->create_document( 'Fix the search', '<!-- wp:paragraph --><p>Start with accents.</p><!-- /wp:paragraph -->' );
		$this->add_to_collection( $row_id, $collection_id );
		update_post_meta( $row_id, "field-{$effort_id}", '8' );

		$result = $this->read( $row_id );

		$this->assertSame( $row_id, $result['id'] );
		$this->assertSame( 'Fix the search', $result['title'] );
		$this->assertSame( 'private', $result['status'] );
		$this->assertSame(
			array(
				array(
					'id'    => $collection_id,
					'title' => 'Tasks',
				),
			),
			$result['collections']
		);
		$properties = array_column( $result['properties'], null, 'key' );
		$this->assertSame( 'Effort', $properties[ "field-{$effort_id}" ]['label'] );
		$this->assertSame( 'number', $properties[ "field-{$effort_id}" ]['type'] );
		$this->assertEquals( 8, $properties[ "field-{$effort_id}" ]['value'] );
		$this->assertSame( '', $properties[ "field-{$notes_id}" ]['value'] );
		$this->assertSame( 'Start with accents.', $result['content']['text'] );
	}

	public function test_property_text_is_what_people_see(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Tasks' );
		$status_id     = $this->add_field( $collection_id, 'Status', 'select' );
		$number_id     = $this->add_field( $collection_id, 'ID', 'unique_id' );
		// The option was renamed, and its saved value didn't change.
		update_post_meta( $status_id, 'options', '[{"value":"in-progress","label":"Blocked"}]' );
		update_post_meta( $number_id, 'id_prefix', 'TASK' );
		$document_id = $this->create_document( 'Fix the search' );
		$this->add_to_collection( $document_id, $collection_id );
		update_post_meta( $document_id, "field-{$status_id}", 'in-progress' );
		update_post_meta( $document_id, "field-{$number_id}", '8' );

		$properties = array_column( $this->read( $document_id )['properties'], null, 'label' );

		$this->assertSame( 'in-progress', $properties['Status']['value'] );
		$this->assertSame( 'Blocked', $properties['Status']['text'] );
		$this->assertSame( 'TASK-8', $properties['ID']['text'] );
	}

	public function test_leaves_out_collections_the_user_cannot_read(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$author      = $this->create_user( 'author' );
		$private_id  = $this->create_document( 'Salaries', '', $this->create_user( 'editor' ) );
		$own_id      = $this->create_document( '', '', $author );
		$document_id = $this->create_document( 'Notes', '', $author );
		foreach ( array( $private_id, $own_id ) as $collection_id ) {
			$this->add_field( $collection_id, 'Effort', 'number' );
		}
		wp_set_object_terms( $document_id, array( TraitTaxonomy::term_id_for_trait( $private_id ), TraitTaxonomy::term_id_for_trait( $own_id ) ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $document_id );
		wp_set_current_user( $author );

		$this->assertSame(
			array(
				array(
					'id'    => $own_id,
					'title' => '(untitled)',
				),
			),
			$this->read( $document_id )['collections']
		);
	}

	public function test_does_not_read_a_document_the_user_cannot_edit(): void {
		$editor       = $this->create_user( 'editor' );
		$private_id   = $this->create_document( 'Salaries', '', $editor );
		$published_id = $this->create_document( 'Handbook', '', $editor );
		$password_id  = $this->create_document( 'Offer', '', $editor );
		wp_update_post(
			array(
				'ID'          => $published_id,
				'post_status' => 'publish',
			)
		);
		wp_update_post(
			array(
				'ID'            => $password_id,
				'post_status'   => 'publish',
				'post_password' => 'open',
			)
		);

		foreach ( array( 'author', 'subscriber', 'logged out' ) as $role ) {
			wp_set_current_user( 'logged out' === $role ? 0 : $this->create_user( $role ) );
			foreach ( array( $private_id, $published_id, $password_id ) as $id ) {
				$result = $this->read( $id );
				$this->assertInstanceOf( WP_Error::class, $result, $role );
				$this->assertSame( 'ability_invalid_permissions', $result->get_error_code(), $role );
			}
		}
	}

	public function test_relations_and_rollups_show_nothing_from_a_collection_the_user_cannot_read(): void {
		$author = $this->create_user( 'author' );
		$editor = $this->create_user( 'editor' );
		$row_id = $this->create_document_related_to( 'Salaries', $editor, $author );

		wp_set_current_user( $editor );
		$properties = array_column( $this->read( $row_id )['properties'], null, 'label' );
		$this->assertSame( 'Ada', $properties['People']['text'] );
		$this->assertSame( '90000', $properties['Amounts']['text'] );

		wp_set_current_user( $author );
		$properties = array_column( $this->read( $row_id )['properties'], null, 'label' );
		$this->assertSame( array(), $properties['People']['value'] );
		$this->assertSame( '', $properties['People']['text'] );
		$this->assertNull( $properties['Amounts']['value'] );
		$this->assertSame( '', $properties['Amounts']['text'] );
	}

	public function test_relations_and_rollups_leave_out_trashed_documents(): void {
		$editor = $this->create_user( 'editor' );
		$row_id = $this->create_document_related_to( 'Salaries', $editor, $editor );
		wp_set_current_user( $editor );
		$properties = array_column( $this->read( $row_id )['properties'], null, 'label' );
		wp_trash_post( $properties['People']['value'][0]['id'] );

		$properties = array_column( $this->read( $row_id )['properties'], null, 'label' );

		$this->assertSame( array(), $properties['People']['value'] );
		$this->assertNull( $properties['Amounts']['value'] );
	}

	public function test_people_who_cant_use_cortext_cant_read_a_document(): void {
		// Edits everyone's documents but can't publish, so Cortext stays closed.
		add_role(
			'cortext_reviewer',
			'Reviewer',
			array(
				'read'               => true,
				'edit_posts'         => true,
				'edit_others_posts'  => true,
				'edit_private_posts' => true,
				'read_private_posts' => true,
			)
		);
		try {
			$document_id = $this->create_document( 'Salaries', '', $this->create_user( 'editor' ) );
			foreach ( array( 'contributor', 'cortext_reviewer' ) as $role ) {
				$user_id = $this->create_user( $role );
				wp_set_current_user( $user_id );
				$own_id = $this->create_document( 'Notes', '', $user_id );
				foreach ( array( $document_id, $own_id ) as $id ) {
					$result = $this->read( $id );
					$this->assertInstanceOf( WP_Error::class, $result, $role );
					$this->assertSame( 'ability_invalid_permissions', $result->get_error_code(), $role );
				}
			}
		} finally {
			remove_role( 'cortext_reviewer' );
		}
	}

	public function test_leaves_out_archived_and_trashed_documents_and_other_posts(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$archived = $this->create_document( 'Archived' );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		$trashed = $this->create_document( 'Trashed' );
		wp_trash_post( $trashed );
		$post = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Blog post',
			)
		);

		foreach ( array( $archived, $trashed, $post ) as $id ) {
			$result = $this->read( $id );
			$this->assertInstanceOf( WP_Error::class, $result );
			$this->assertSame( 'cortext_document_not_found', $result->get_error_code() );
		}
	}

	/**
	 * Saved blocks read as the text people see, with light Markdown marks.
	 *
	 * @dataProvider provide_content
	 *
	 * @param string $content  Saved blocks.
	 * @param string $expected Text they read as.
	 */
	public function test_writes_content_as_text( string $content, string $expected ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$this->assertSame( $expected, $this->read( $this->create_document( 'Notes', $content ) )['content']['text'] );
	}

	public static function provide_content(): array {
		return array(
			'the header blocks are left out'    => array(
				'<!-- wp:cortext/document-icon /--><!-- wp:post-title {"level":1} /--><!-- wp:cortext/document-properties /--><!-- wp:paragraph --><p>Hello</p><!-- /wp:paragraph -->',
				'Hello',
			),
			'headings and paragraphs'           => array(
				'<!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Plan &amp; dates</h3><!-- /wp:heading --><!-- wp:paragraph --><p>One <strong>bold</strong>  step.<br>Then another.</p><!-- /wp:paragraph -->',
				"### Plan & dates\n\nOne bold step.\nThen another.",
			),
			'nested and numbered lists'         => array(
				'<!-- wp:list --><ul><!-- wp:list-item --><li>Fruit<!-- wp:list {"ordered":true,"start":3} --><ol start="3"><!-- wp:list-item --><li>Pear</li><!-- /wp:list-item --><!-- wp:list-item --><li>Fig</li><!-- /wp:list-item --></ol><!-- /wp:list --></li><!-- /wp:list-item --><!-- wp:list-item --><li>Bread</li><!-- /wp:list-item --></ul><!-- /wp:list --><!-- wp:paragraph --><p>Done</p><!-- /wp:paragraph -->',
				"- Fruit\n  3. Pear\n  4. Fig\n- Bread\n\nDone",
			),
			'to-dos'                            => array(
				'<!-- wp:list {"toDo":true} --><ul><!-- wp:list-item {"checked":true} --><li>Book</li><!-- /wp:list-item --><!-- wp:list-item {"checked":false} --><li>Pack</li><!-- /wp:list-item --></ul><!-- /wp:list -->',
				"- [x] Book\n- [ ] Pack",
			),
			'quotes'                            => array(
				'<!-- wp:quote --><blockquote class="wp-block-quote"><!-- wp:paragraph --><p>Less</p><!-- /wp:paragraph --><!-- wp:paragraph --><p>is more</p><!-- /wp:paragraph --></blockquote><!-- /wp:quote -->',
				"> Less\n>\n> is more",
			),
			'tables'                            => array(
				'<!-- wp:table --><figure class="wp-block-table"><table><thead><tr><th>City</th><th>Days</th></tr></thead><tbody><tr><td></td><td>3</td></tr></tbody></table></figure><!-- /wp:table -->',
				"City | Days\n | 3",
			),
			'line breaks stay in their cell'    => array(
				'<!-- wp:table --><figure class="wp-block-table"><table><tbody><tr><td>a<br>b</td><td>c</td></tr></tbody></table></figure><!-- /wp:table -->',
				'a b | c',
			),
			'bookmarks'                         => array(
				'<!-- wp:cortext/bookmark {"url":"https://example.com/a","title":"A site","description":"What it is","icon":"https://example.com/i.png"} /-->',
				"[A site](https://example.com/a)\nWhat it is",
			),
			'video and audio'                   => array(
				'<!-- wp:video --><figure class="wp-block-video"><video controls src="https://example.com/v.mp4"></video></figure><!-- /wp:video --><!-- wp:audio --><figure class="wp-block-audio"><audio controls src="https://example.com/a.mp3"></audio></figure><!-- /wp:audio -->',
				"[Video](https://example.com/v.mp4)\n\n[Audio](https://example.com/a.mp3)",
			),
			'an equation from an import'        => array(
				'<!-- wp:math {"latex":"a \u003c b"} --><div class="wp-block-math"><math display="block"></math></div><!-- /wp:math -->',
				'$a < b$',
			),
			'an equation from the editor'       => array(
				'<!-- wp:math --><div class="wp-block-math"><math display="block"><semantics><mfrac><mn>1</mn><mn>2</mn></mfrac><annotation encoding="application/x-tex">\frac{1}{2}</annotation></semantics></math></div><!-- /wp:math -->',
				'$\frac{1}{2}$',
			),
			'inline math'                       => array(
				'<!-- wp:paragraph --><p>So <math data-latex="x^2"><msup><mi>x</mi><mn>2</mn></msup></math> grows.</p><!-- /wp:paragraph -->',
				'So $x^2$ grows.',
			),
			'code keeps its spacing'            => array(
				'<!-- wp:code --><pre class="wp-block-code"><code>if ( a ) {' . "\n" . '    b &lt; c;' . "\n" . '}</code></pre><!-- /wp:code -->',
				"```\nif ( a ) {\n    b < c;\n}\n```",
			),
			'code keeps blank lines and fences' => array(
				'<!-- wp:code --><pre class="wp-block-code"><code>a  ' . "\n\n\n" . '```' . "\n" . 'b</code></pre><!-- /wp:code --><!-- wp:paragraph --><p>After</p><!-- /wp:paragraph -->',
				"````\na  \n\n\n```\nb\n````\n\nAfter",
			),
			'empty code'                        => array(
				'<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph --><!-- wp:code --><pre class="wp-block-code"><code></code></pre><!-- /wp:code --><!-- wp:paragraph --><p>After</p><!-- /wp:paragraph -->',
				"Before\n\nAfter",
			),
			'verse is not code'                 => array(
				'<!-- wp:verse --><pre class="wp-block-verse">One' . "\n" . '  two</pre><!-- /wp:verse -->',
				"One\n  two",
			),
			'decoration is left out'            => array(
				'<!-- wp:html --><div><div aria-hidden="true"><div>*</div></div><p>Mind the <span aria-hidden="true">&rarr;</span>gap</p></div><!-- /wp:html -->',
				'Mind the gap',
			),
			'files show one link'               => array(
				'<!-- wp:file {"id":9,"href":"https://example.com/a.pdf"} --><div class="wp-block-file"><a id="f" href="https://example.com/a.pdf">Contract</a><a href="https://example.com/a.pdf" class="wp-block-file__button wp-element-button" download aria-describedby="f">Download</a></div><!-- /wp:file -->',
				'[Contract](https://example.com/a.pdf)',
			),
			'links keep their address'          => array(
				'<!-- wp:paragraph --><p>See <a href="https://example.com/a?b=1&amp;c=2">the report</a> or <a href="https://example.com">https://example.com</a>.</p><!-- /wp:paragraph -->',
				'See [the report](https://example.com/a?b=1&c=2) or https://example.com.',
			),
			'images say what they show'         => array(
				'<!-- wp:image --><figure class="wp-block-image"><img src="https://example.com/a.png" alt="Floor plan"/><figcaption>Second floor</figcaption></figure><!-- /wp:image -->',
				"[Image: Floor plan]\n\nSecond floor",
			),
			'embeds keep their address'         => array(
				'<!-- wp:embed {"url":"https://example.com/v"} --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">' . "\nhttps://example.com/v\n" . '</div></figure><!-- /wp:embed -->',
				'https://example.com/v',
			),
			'scripts and styles are left out'   => array(
				'<!-- wp:html --><style>p{color:red}</style><script>alert( 1 )</script><p>Seen</p><!-- /wp:html -->',
				'Seen',
			),
		);
	}

	public function test_names_mentions_and_embedded_collections_with_their_id(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$plan_id       = $this->create_document( 'Launch plan' );
		$collection_id = $this->create_document( 'Tasks' );
		$this->add_field( $collection_id, 'Effort', 'number' );
		$untitled_id = $this->create_document( '' );
		$document_id = $this->create_document(
			'Notes',
			sprintf(
				'<!-- wp:paragraph --><p>From <a class="cortext-mention" data-crtxt-mention="%1$d" href="#">An old name</a>.</p><!-- /wp:paragraph --><!-- wp:cortext/data-view {"collectionId":%2$d} /--><!-- wp:cortext/data-view {"collectionId":%3$d} /-->',
				$plan_id,
				$collection_id,
				$untitled_id
			)
		);

		$this->assertSame(
			"From [Launch plan, document {$plan_id}].\n\n[Tasks, collection {$collection_id}]\n\n[(untitled), collection {$untitled_id}]",
			$this->read( $document_id )['content']['text']
		);
	}

	public function test_does_not_name_an_embedded_collection_the_user_cannot_read(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$author        = $this->create_user( 'author' );
		$collection_id = $this->create_document( 'Salaries', '', $this->create_user( 'editor' ) );
		$document_id   = $this->create_document( 'Notes', sprintf( '<!-- wp:cortext/data-view {"collectionId":%d} /-->', $collection_id ), $author );
		wp_set_current_user( $author );

		$this->assertSame( "[collection {$collection_id}]", $this->read( $document_id )['content']['text'] );
	}

	public function test_a_mention_the_user_cannot_read_keeps_only_its_saved_text(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$author      = $this->create_user( 'author' );
		$salaries_id = $this->create_document( 'Salaries for 2027', '', $this->create_user( 'editor' ) );
		$document_id = $this->create_document( 'Notes', sprintf( '<!-- wp:paragraph --><p>From <a class="cortext-mention" data-crtxt-mention="%d" href="#">Pay</a>.</p><!-- /wp:paragraph -->', $salaries_id ), $author );
		wp_set_current_user( $author );

		$this->assertSame( 'From Pay.', $this->read( $document_id )['content']['text'] );
	}

	public function test_properties_in_the_text_show_the_document_s_own_values(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Tasks' );
		$owner_id      = $this->add_field( $collection_id, 'Owner', 'text' );
		$document_id   = $this->create_document( 'Fix the search', sprintf( '<!-- wp:paragraph --><p>Ask <span class="cortext-property" data-crtxt-property="%d">Ada</span>.</p><!-- /wp:paragraph -->', $owner_id ) );
		$this->add_to_collection( $document_id, $collection_id );
		update_post_meta( $document_id, "field-{$owner_id}", 'Grace' );

		$this->assertSame( 'Ask Grace.', $this->read( $document_id )['content']['text'] );
	}

	public function test_puts_the_global_post_back(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$other           = get_post( $this->create_document( 'Other' ) );
		$GLOBALS['post'] = $other; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- The test checks it.

		$this->read( $this->create_document( 'Notes', '<!-- wp:paragraph --><p>Hi</p><!-- /wp:paragraph -->' ) );

		$this->assertSame( $other, $GLOBALS['post'] );
		unset( $GLOBALS['post'] );
	}

	/**
	 * Runs the ability.
	 *
	 * @param int $id Document ID.
	 * @return array<string,mixed>|WP_Error
	 */
	private function read( int $id ) {
		return wp_get_ability( 'cortext/document-get' )->execute( array( 'id' => $id ) );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}

	private function create_document( string $title, string $content = '', int $author = 0 ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => $title,
				'post_content' => $content,
				'post_author'  => $author,
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	private function add_field( int $collection_id, string $title, string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	/**
	 * Creates a document in a collection of `$author`, related to "Ada" in a
	 * private collection of `$owner`, with a rollup of Ada's amount.
	 *
	 * @param string $title  Title of the related collection.
	 * @param int    $owner  Author of the related collection.
	 * @param int    $author Author of the document.
	 */
	private function create_document_related_to( string $title, int $owner, int $author ): int {
		$related_id = $this->create_document( $title, '', $owner );
		$amount_id  = $this->add_field( $related_id, 'Amount', 'text' );
		$target_id  = $this->create_document( 'Ada', '', $owner );
		$this->add_to_collection( $target_id, $related_id );
		update_post_meta( $target_id, "field-{$amount_id}", '90000' );

		$collection_id = $this->create_document( 'Team', '', $author );
		$relation_id   = $this->add_field( $collection_id, 'People', 'relation' );
		$rollup_id     = $this->add_field( $collection_id, 'Amounts', 'rollup' );
		update_post_meta( $relation_id, 'related_collection_id', (string) $related_id );
		update_post_meta( $rollup_id, 'rollup_relation_field_id', (string) $relation_id );
		update_post_meta( $rollup_id, 'rollup_target_field_id', (string) $amount_id );
		update_post_meta( $rollup_id, 'rollup_aggregator', 'show_original' );
		$document_id = $this->create_document( 'Notes', '', $author );
		$this->add_to_collection( $document_id, $collection_id );
		add_post_meta( $document_id, "field-{$relation_id}", (string) $target_id );
		return $document_id;
	}

	private function add_to_collection( int $document_id, int $collection_id ): void {
		wp_set_object_terms( $document_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $document_id );
	}
}
