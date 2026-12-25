// the reader is the owner's. a guest gets a post's row, its title, blurb and
// picture, and reads the post itself on the author's site
import { postBlurb, extractFirstImage } from '../assets/src/feedRules.js'
import { memberByToken, isOwnerPubkey } from './auth.js'

export const guestPost = ({ content, ...post }) => ({
  ...post,
  blurb: postBlurb(content),
  thumb: extractFirstImage(content || '', post.url) || null
})

export const ownerPost = post => post

export const isOwnerRequest = async (req, env) => {
  const token = req.headers?.get('authorization')?.replace('Bearer ', '')
  return isOwnerPubkey(await memberByToken(token, env.DISCOVER_DB), env)
}

// the same url answers the owner and guests differently: the owner's copy is
// never cached, and no cache hands one the other's
export const readerHeaders = (res, owner) => {
  res.headers.set('Vary', 'Authorization')
  if (owner) res.headers.set('Cache-Control', 'private, no-store')
  return res
}
