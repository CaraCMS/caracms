/**
 * Connect Claude's level in the pane, while the page has the stage: what Claude can do
 * through the connector, and what is still done in the editor.
 */
import { CONNECT_DOCS } from '../../connect/ConnectStage.tsx';
import { useEditor, useStore } from '../../context.tsx';
import { Icon } from '../../shell/Icons.tsx';
import { CurrentHead, LevelTab, Trail } from '../parts.tsx';

const CAN = [
	'Find and read any page, post or setting',
	'Change words, images and links',
	'Add, remove and reorder a page’s blocks',
	'Add and delete pages and posts',
	'Upload images, with a link it gives you',
	'Publish, only when you ask',
];
const HERE = ['Moving and arranging pages', 'The order of a list of posts', 'Video', 'Who can sign in'];

export function ConnectLevel() {
	const editor = useEditor();
	const brand = useStore(editor.brand, (b) => b.name);
	return (
		<>
			<Trail>
				<LevelTab name={brand} onClick={() => editor.goUp()} />
				<CurrentHead back={{ label: `Back to ${brand}`, onClick: () => editor.goUp() }} title="Connect Claude" sub="Change the site by asking Claude" />
			</Trail>
			<div className="side-body" data-connect="about">
				<div className="sec-h">What Claude can do here</div>
				<ul className="cx-list can">
					{CAN.map((line) => (
						<li key={line}>
							<Icon name="check" />
							<span>{line}</span>
						</li>
					))}
				</ul>
				<div className="sec-h">Still done here, in the editor</div>
				<ul className="cx-list">
					{HERE.map((line) => (
						<li key={line}>
							<Icon name="arrow-r" />
							<span>{line}</span>
						</li>
					))}
				</ul>
				<p className="cx-side-p">Ask Claude for one of these and it says where it’s done, with a link to the right screen.</p>
				<p className="cx-side-link">
					<a className="linkbtn" href={CONNECT_DOCS} target="_blank" rel="noopener noreferrer">
						Using Claude with your site <Icon name="ext" size="xs" />
					</a>
				</p>
			</div>
		</>
	);
}
