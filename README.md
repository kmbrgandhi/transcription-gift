# Chinese songs, two notations

A web page that shows four classic Chinese songs in numbered notation (简谱) and staff notation (五线谱). Press **Play**, and the note you hear lights up in both notations and in a moving piano-roll strip.

The songs are 茉莉花 (Jasmine Flower), 送别 (Farewell), 康定情歌 (Kangding Love Song), and 两只老虎 (Two Tigers).

This page is the first part of a music transcription (扒谱) tool.

## Where the notes come from

The notes and lyrics are copied from the LilyPond scores in these Wikipedia articles. A script converted them, and the results were checked against the images that Wikipedia renders from the same scores.

- [Mo Li Hua](https://en.wikipedia.org/wiki/Mo_Li_Hua) (English Wikipedia, Melody section)
- [送别 (歌曲)](https://zh.wikipedia.org/wiki/送别_(歌曲)) (Chinese Wikipedia, 旋律 section)
- [康定情歌](https://zh.wikipedia.org/wiki/康定情歌) (Chinese Wikipedia, 歌词与旋律 section)
- [Frère Jacques](https://en.wikipedia.org/wiki/Fr%C3%A8re_Jacques) for the melody of 两只老虎, and [Two Tigers (nursery rhyme)](https://en.wikipedia.org/wiki/Two_Tigers_(nursery_rhyme)) for the words

The lyrics of 送别 and 康定情歌 are shown in simplified characters. Wikipedia gives them in traditional characters.

## License

The scores and lyrics are adapted from Wikipedia and shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), the same license as their source.

## How it works

`index.html` is the whole page. It loads [abcjs](https://www.abcjs.net/) 6.7.3 from cdnjs to draw the staff. The page draws the 简谱 itself, and it plays the notes with the browser's Web Audio API.
