import * as Eng from './engine';
import { useEngine } from './App';
import * as Song from './song';
import { LeftTabs } from './ProjectPanel';

export function Outliner() {
    useEngine();
    const sel = Eng.ui.selected, full = Eng.freePair() < 0;
    return (
        <aside className="panel outliner">
            <LeftTabs first="Scene" />
            <div className="list">
                {Eng.scene.sprites.map(s => (
                    <div key={s.id} className={'row' + (s.id === sel ? ' sel' : '')} onClick={() => Eng.select(s.id)}>
                        {s.name}<span className="muted mono">spr{Eng.channelOf(s)}</span>
                    </div>
                ))}
                {Eng.scene.sprites.length === 0 && <div className="hint">No sprites yet.</div>}
                <div className="ph globals">Globals</div>
                <div className={'row' + (Eng.ui.songSel ? ' sel' : '')} onClick={Eng.selectSong}>
                    Song<span className="muted mono">{Song.song.name || 'none'}</span>
                </div>
                <div className={'row' + (Eng.ui.picSel ? ' sel' : '')} onClick={Eng.selectPicture} title="The playfield behind the sprites: a picture exported to demo/img/">
                    Picture<span className="muted mono ell">{Eng.picture.file?.replace(/^demo\/img\//, '') ?? 'none'}</span>
                </div>
            </div>
            <div className="actions">
                <button className="btn" disabled={full || !Eng.ui.running || Eng.mode.asm} onClick={Eng.addSprite}
                    title={full ? 'All 8 hardware sprites are in use' : 'Add a 16 x 16 sprite'}>+ Sprite</button>
                <button className="btn" disabled={sel === null || Eng.mode.asm} onClick={() => sel !== null && Eng.deleteSprite(sel)}>Delete</button>
            </div>
        </aside>
    );
}
