// A name the user typed or received, isolated so right-to-left text never reorders what is around it.
import React from 'react'

export const EDITED_MARK = ' (*)'

export const UserName = ({
  name,
  edited,
}: {
  name: string
  edited?: boolean
}) => (
  <>
    <bdi>{name}</bdi>
    {edited ? EDITED_MARK : ''}
  </>
)
